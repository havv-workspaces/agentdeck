use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tempfile::TempDir;

fn bin() -> Command {
    Command::new(env!("CARGO_BIN_EXE_agentdeck-scan"))
}

/// Runs the binary and returns (exit code, stdout, parsed JSON if stdout is JSON).
fn run(args: &[&str]) -> (i32, String, Option<Value>) {
    let out = bin().args(args).output().expect("spawn agentdeck-scan");
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    let json = serde_json::from_str(&stdout).ok();
    (out.status.code().unwrap_or(-1), stdout, json)
}

fn scan(root: &Path, extra: &[&str]) -> Value {
    let mut args = vec!["--root", root.to_str().unwrap()];
    args.extend_from_slice(extra);
    let (code, stdout, json) = run(&args);
    assert_eq!(code, 0, "stdout: {stdout}");
    json.unwrap_or_else(|| panic!("not json: {stdout}"))
}

fn write(path: &Path, bytes: usize) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, vec![b'x'; bytes]).unwrap();
}

fn names(v: &Value, key: &str) -> Vec<String> {
    v[key]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| PathBuf::from(c["path"].as_str().unwrap()).file_name().unwrap().to_string_lossy().into_owned())
        .collect()
}

#[test]
fn sums_sizes_of_a_small_tree() {
    let t = TempDir::new().unwrap();
    write(&t.path().join("a.bin"), 100);
    write(&t.path().join("sub/b.bin"), 200);
    write(&t.path().join("sub/deep/c.bin"), 300);
    let r = scan(t.path(), &[]);
    assert_eq!(r["schema"], 1);
    assert_eq!(r["totalBytes"], 600);
    assert_eq!(r["files"], 3);
    assert_eq!(r["dirs"], 3);
    assert_eq!(r["truncated"], false);
    assert_eq!(r["children"][0]["bytes"], 500);
    assert_eq!(r["children"][0]["files"], 2);
    assert_eq!(names(&r, "children"), ["sub"]);
}

#[test]
fn children_are_sorted_by_size_and_largest_honours_depth_and_top() {
    let t = TempDir::new().unwrap();
    for (name, size) in [("small", 10), ("big", 1000), ("mid", 100)] {
        write(&t.path().join(name).join("nested").join("f.bin"), size);
    }
    let r = scan(t.path(), &[]);
    assert_eq!(names(&r, "children"), ["big", "mid", "small"]);
    // default depth 3 includes the nested dirs; --depth 1 only the direct children
    assert_eq!(r["largest"].as_array().unwrap().len(), 6);
    let r1 = scan(t.path(), &["--depth", "1"]);
    assert_eq!(names(&r1, "largest"), ["big", "mid", "small"]);
    let top = scan(t.path(), &["--top", "2"]);
    assert_eq!(top["largest"].as_array().unwrap().len(), 2);
    assert_eq!(top["largest"][0]["bytes"], 1000);
}

#[test]
fn does_not_follow_a_symlink_loop() {
    let t = TempDir::new().unwrap();
    write(&t.path().join("f.bin"), 50);
    #[cfg(unix)]
    let made = std::os::unix::fs::symlink(t.path(), t.path().join("loop")).is_ok();
    #[cfg(windows)]
    let made = std::os::windows::fs::symlink_dir(t.path(), t.path().join("loop")).is_ok();
    if !made {
        eprintln!("skipped: the OS refused to create a symlink");
        return;
    }
    let r = scan(t.path(), &[]);
    assert_eq!(r["totalBytes"], 50);
    assert!(r["skipped"]["reparse"].as_u64().unwrap() >= 1);
}

#[cfg(windows)]
#[test]
fn does_not_follow_a_junction() {
    let t = TempDir::new().unwrap();
    write(&t.path().join("real/f.bin"), 1000);
    let link = t.path().join("link");
    let ok = Command::new("cmd").args(["/C", "mklink", "/J", link.to_str().unwrap(), t.path().join("real").to_str().unwrap()]).output().map(|o| o.status.success()).unwrap_or(false);
    assert!(ok, "mklink /J failed");
    let r = scan(t.path(), &[]);
    assert_eq!(r["totalBytes"], 1000, "the junction target must be counted once");
    assert!(r["skipped"]["reparse"].as_u64().unwrap() >= 1);
}

#[test]
fn an_unreadable_directory_is_counted_not_fatal() {
    let t = TempDir::new().unwrap();
    write(&t.path().join("ok/f.bin"), 10);
    let locked = t.path().join("locked");
    fs::create_dir_all(&locked).unwrap();
    write(&locked.join("secret.bin"), 99);
    #[cfg(unix)]
    let restore = {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        // running as root can still read it: nothing to test then
        if fs::read_dir(&locked).is_ok() {
            fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
            return;
        }
        locked.clone()
    };
    #[cfg(windows)]
    let restore = {
        let denied = Command::new("icacls").args([locked.to_str().unwrap(), "/deny", "*S-1-1-0:(RX)"]).output().map(|o| o.status.success()).unwrap_or(false);
        if !denied || fs::read_dir(&locked).is_ok() {
            let _ = Command::new("icacls").args([locked.to_str().unwrap(), "/remove:d", "*S-1-1-0"]).output();
            eprintln!("skipped: could not deny access");
            return;
        }
        locked.clone()
    };
    struct Restore(PathBuf);
    impl Drop for Restore {
        fn drop(&mut self) {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&self.0, fs::Permissions::from_mode(0o755));
            }
            #[cfg(windows)]
            {
                let _ = Command::new("icacls").args([self.0.to_str().unwrap(), "/remove:d", "*S-1-1-0"]).output();
            }
        }
    }
    let _guard = Restore(restore);
    let r = scan(t.path(), &[]);
    assert_eq!(r["totalBytes"], 10);
    assert!(r["skipped"]["denied"].as_u64().unwrap() >= 1);
}

#[test]
fn a_path_over_260_characters_is_scanned() {
    let t = TempDir::new().unwrap();
    let mut p = t.path().to_path_buf();
    while p.to_string_lossy().len() < 330 {
        p.push("a-rather-long-directory-name-0123456789");
    }
    fs::create_dir_all(&p).unwrap();
    fs::write(p.join("deep.bin"), vec![b'x'; 10]).unwrap();
    let r = scan(t.path(), &[]);
    assert_eq!(r["totalBytes"], 10);
    assert_eq!(r["files"], 1);
}

#[test]
fn max_seconds_zero_gives_truncated() {
    let t = TempDir::new().unwrap();
    write(&t.path().join("f.bin"), 1);
    let r = scan(t.path(), &["--max-seconds", "0"]);
    assert_eq!(r["truncated"], true);
}

#[test]
fn output_stays_under_300_kib_for_a_wide_tree() {
    let t = TempDir::new().unwrap();
    for i in 0..4000 {
        write(&t.path().join(format!("a-directory-with-a-quite-long-name-for-padding-{i:05}")).join("f.bin"), 1 + i % 7);
    }
    let (code, stdout, json) = run(&["--root", t.path().to_str().unwrap(), "--top", "100000"]);
    assert_eq!(code, 0);
    assert!(stdout.len() < 300 * 1024, "output was {} bytes", stdout.len());
    let r = json.expect("valid json after trimming");
    assert_eq!(r["trimmed"], true);
    assert!(r["totalBytes"].as_u64().unwrap() > 0);
}

#[test]
fn version_prints_the_crate_version() {
    let (code, stdout, _) = run(&["--version"]);
    assert_eq!(code, 0);
    assert!(stdout.contains("0.1.0"), "{stdout}");
}

#[test]
fn bad_arguments_exit_2_without_json_on_stdout() {
    let t = TempDir::new().unwrap();
    let file = t.path().join("f.bin");
    write(&file, 1);
    for args in [
        vec![],
        vec!["--nope"],
        vec!["--root"],
        vec!["--root", t.path().to_str().unwrap(), "--top", "abc"],
        vec!["--root", t.path().to_str().unwrap(), "--depth", "0"],
        vec!["--root", file.to_str().unwrap()],
        vec!["--root", t.path().join("missing").to_str().unwrap()],
    ] {
        let (code, stdout, json) = run(&args);
        assert_eq!(code, 2, "{args:?}");
        assert!(json.is_none(), "{args:?} printed {stdout}");
    }
}
