//! Parallel, read-only folder size scan. Metadata only: no file is opened, nothing is written or deleted.
//! Symlinks, junctions and mount points are never entered (they loop and double count); cloud-only placeholders
//! are not counted (they take no space on the drive). Size is the logical length; hardlinks are counted per name.

use crate::winattr;
use serde::Serialize;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

pub struct Options {
    pub root: PathBuf,
    /// deepest directory level listed in `largest` (1 = direct children of the root)
    pub depth: u32,
    pub top: usize,
    pub threads: usize,
    pub max_seconds: u64,
}

#[derive(Serialize, Default, Debug)]
pub struct Skipped {
    pub denied: u64,
    pub reparse: u64,
    pub cloud: u64,
    pub errors: u64,
}

#[derive(Serialize, Debug)]
pub struct Child {
    pub path: String,
    pub bytes: u64,
    pub files: u64,
}

#[derive(Serialize, Debug)]
pub struct Largest {
    pub path: String,
    pub bytes: u64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub schema: u32,
    pub root: String,
    pub total_bytes: u64,
    pub files: u64,
    pub dirs: u64,
    pub skipped: Skipped,
    pub elapsed_ms: u64,
    pub truncated: bool,
    /// the lists were cut to keep the JSON small
    pub trimmed: bool,
    pub children: Vec<Child>,
    pub largest: Vec<Largest>,
}

struct Task {
    id: usize,
    parent: usize,
    depth: u32,
    path: PathBuf,
}

struct Rec {
    parent: usize,
    depth: u32,
    path: Option<PathBuf>,
    bytes: u64,
    files: u64,
}

struct Shared<'a> {
    opts: &'a Options,
    cancel: &'a AtomicBool,
    deadline: Instant,
    queue: Mutex<Vec<Task>>,
    cv: Condvar,
    /// tasks queued or being processed; the scan is over when it reaches 0
    pending: AtomicUsize,
    next_id: AtomicUsize,
    truncated: AtomicBool,
    dirs: AtomicU64,
    denied: AtomicU64,
    reparse: AtomicU64,
    cloud: AtomicU64,
    errors: AtomicU64,
}

pub fn display(p: &Path) -> String {
    let s = p.to_string_lossy();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

pub fn run(opts: &Options, cancel: &AtomicBool) -> Report {
    let started = Instant::now();
    let shared = Shared {
        opts,
        cancel,
        deadline: started + Duration::from_secs(opts.max_seconds),
        queue: Mutex::new(vec![Task { id: 0, parent: usize::MAX, depth: 0, path: opts.root.clone() }]),
        cv: Condvar::new(),
        pending: AtomicUsize::new(1),
        next_id: AtomicUsize::new(1),
        truncated: AtomicBool::new(false),
        dirs: AtomicU64::new(0),
        denied: AtomicU64::new(0),
        reparse: AtomicU64::new(0),
        cloud: AtomicU64::new(0),
        errors: AtomicU64::new(0),
    };
    let mut recs: Vec<(usize, Rec)> = Vec::new();
    std::thread::scope(|s| {
        let handles: Vec<_> = (0..opts.threads.max(1)).map(|_| s.spawn(|| worker(&shared))).collect();
        for h in handles {
            recs.extend(h.join().unwrap_or_default());
        }
    });

    // Children always get a larger id than their parent, so one reverse pass rolls every directory up into its parent.
    let n = shared.next_id.load(Ordering::SeqCst);
    let mut slots: Vec<Option<Rec>> = (0..n).map(|_| None).collect();
    for (id, rec) in recs {
        slots[id] = Some(rec);
    }
    let mut bytes = vec![0u64; n];
    let mut files = vec![0u64; n];
    for (i, slot) in slots.iter().enumerate() {
        if let Some(r) = slot {
            bytes[i] = r.bytes;
            files[i] = r.files;
        }
    }
    for i in (1..n).rev() {
        if let Some(r) = &slots[i] {
            if r.parent < n {
                bytes[r.parent] += bytes[i];
                files[r.parent] += files[i];
            }
        }
    }

    let mut children: Vec<Child> = Vec::new();
    let mut largest: Vec<Largest> = Vec::new();
    for (i, slot) in slots.iter().enumerate().skip(1) {
        let Some(r) = slot else { continue };
        let Some(path) = &r.path else { continue };
        if r.depth == 1 {
            children.push(Child { path: display(path), bytes: bytes[i], files: files[i] });
        }
        if r.depth >= 1 && r.depth <= opts.depth {
            largest.push(Largest { path: display(path), bytes: bytes[i] });
        }
    }
    children.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.path.cmp(&b.path)));
    largest.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.path.cmp(&b.path)));
    children.truncate(opts.top);
    largest.truncate(opts.top);

    Report {
        schema: 1,
        root: display(&opts.root),
        total_bytes: bytes.first().copied().unwrap_or(0),
        files: files.first().copied().unwrap_or(0),
        dirs: shared.dirs.load(Ordering::SeqCst),
        skipped: Skipped {
            denied: shared.denied.load(Ordering::SeqCst),
            reparse: shared.reparse.load(Ordering::SeqCst),
            cloud: shared.cloud.load(Ordering::SeqCst),
            errors: shared.errors.load(Ordering::SeqCst),
        },
        elapsed_ms: started.elapsed().as_millis() as u64,
        truncated: shared.truncated.load(Ordering::SeqCst),
        trimmed: false,
        children,
        largest,
    }
}

fn worker(shared: &Shared) -> Vec<(usize, Rec)> {
    let mut out = Vec::new();
    loop {
        let task = {
            let mut q = shared.queue.lock().unwrap();
            loop {
                if let Some(t) = q.pop() {
                    break Some(t);
                }
                if shared.pending.load(Ordering::SeqCst) == 0 {
                    break None;
                }
                q = shared.cv.wait(q).unwrap();
            }
        };
        let Some(task) = task else { return out };
        let id = task.id;
        out.push((id, process(shared, task)));
        if shared.pending.fetch_sub(1, Ordering::SeqCst) == 1 {
            // last task finished: wake the idle workers so they can exit (lock first so no wake-up is missed)
            let _q = shared.queue.lock().unwrap();
            shared.cv.notify_all();
        }
    }
}

fn process(shared: &Shared, task: Task) -> Rec {
    let keep_path = task.depth <= shared.opts.depth;
    let mut rec = Rec { parent: task.parent, depth: task.depth, path: keep_path.then(|| task.path.clone()), bytes: 0, files: 0 };
    if shared.cancel.load(Ordering::Relaxed) || Instant::now() >= shared.deadline {
        shared.truncated.store(true, Ordering::SeqCst);
        return rec;
    }
    let entries = match fs::read_dir(&task.path) {
        Ok(e) => e,
        Err(e) => {
            let counter = if e.kind() == ErrorKind::PermissionDenied { &shared.denied } else { &shared.errors };
            counter.fetch_add(1, Ordering::SeqCst);
            return rec;
        }
    };
    shared.dirs.fetch_add(1, Ordering::SeqCst);
    let mut subs: Vec<Task> = Vec::new();
    for entry in entries {
        let Ok(entry) = entry else {
            shared.errors.fetch_add(1, Ordering::SeqCst);
            continue;
        };
        let Ok(ft) = entry.file_type() else {
            shared.errors.fetch_add(1, Ordering::SeqCst);
            continue;
        };
        if ft.is_symlink() {
            // symlink, junction or mount point (the std library reports all name-surrogate reparse points here)
            shared.reparse.fetch_add(1, Ordering::SeqCst);
        } else if ft.is_dir() {
            if !should_enter_dir(dir_attributes(&entry)) {
                shared.cloud.fetch_add(1, Ordering::SeqCst);
                continue;
            }
            subs.push(Task { id: shared.next_id.fetch_add(1, Ordering::SeqCst), parent: task.id, depth: task.depth + 1, path: entry.path() });
        } else if ft.is_file() {
            match entry.metadata() {
                Ok(md) if winattr::is_cloud_only(winattr::attributes(&md)) => {
                    shared.cloud.fetch_add(1, Ordering::SeqCst);
                }
                Ok(md) => {
                    rec.bytes += md.len();
                    rec.files += 1;
                }
                Err(_) => {
                    shared.errors.fetch_add(1, Ordering::SeqCst);
                }
            }
        }
    }
    if !subs.is_empty() {
        shared.pending.fetch_add(subs.len(), Ordering::SeqCst);
        let mut q = shared.queue.lock().unwrap();
        q.extend(subs);
        shared.cv.notify_all();
    }
    rec
}

/// Whether a directory may be read. A cloud placeholder directory (OneDrive and other Cloud Files providers) is not
/// populated: listing it makes the sync client fetch the listing over the network, and its files take no space here.
pub(crate) fn should_enter_dir(attrs: u32) -> bool {
    !winattr::is_cloud_only(attrs)
}

/// Attributes of a directory entry: free on Windows (they come with the listing), not needed elsewhere.
fn dir_attributes(entry: &fs::DirEntry) -> u32 {
    #[cfg(windows)]
    {
        entry.metadata().map(|m| winattr::attributes(&m)).unwrap_or(0)
    }
    #[cfg(not(windows))]
    {
        let _ = entry;
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cloud_placeholder_directories_are_not_entered() {
        const DIR: u32 = 0x10;
        const REPARSE: u32 = 0x400;
        assert!(!should_enter_dir(DIR | 0x0040_0000), "RECALL_ON_DATA_ACCESS");
        assert!(!should_enter_dir(DIR | 0x0004_0000), "RECALL_ON_OPEN");
        assert!(!should_enter_dir(DIR | 0x1000), "OFFLINE");
        assert!(should_enter_dir(DIR), "an ordinary directory");
        assert!(should_enter_dir(DIR | REPARSE), "a reparse point that is not a placeholder (e.g. a pinned folder) is still read");
        assert!(should_enter_dir(0), "no attributes (non-Windows)");
    }
}
