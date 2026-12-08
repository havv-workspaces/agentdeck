//! agentdeck-scan: read-only folder size scanner. Prints exactly one JSON object on stdout.
//! Exit codes: 0 done (also when some folders were unreadable or the time limit hit), 2 usage error.

mod scan;
mod winattr;

use scan::{Options, Report};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;

const OUTPUT_CAP: usize = 256 * 1024;

const USAGE: &str = "usage: agentdeck-scan --root <path> [--depth N=3] [--top K=30] [--threads T] [--max-seconds S=600] [--normal-io] | --version";

struct Cli {
    opts: Options,
    normal_io: bool,
}

enum Parsed {
    Run(Cli),
    Version,
}

fn number<T: std::str::FromStr>(flag: &str, value: Option<String>, min: u64, to: impl Fn(u64) -> Option<T>) -> Result<T, String> {
    let v = value.ok_or_else(|| format!("{flag} needs a value"))?;
    let n: u64 = v.parse().map_err(|_| format!("{flag}: not a number: {v}"))?;
    if n < min {
        return Err(format!("{flag} must be at least {min}"));
    }
    to(n).ok_or_else(|| format!("{flag}: value too large: {v}"))
}

fn parse(args: impl Iterator<Item = String>) -> Result<Parsed, String> {
    let default_threads = std::thread::available_parallelism().map(|n| (n.get() / 2).max(1)).unwrap_or(1);
    let mut root: Option<PathBuf> = None;
    let (mut depth, mut top, mut threads, mut max_seconds, mut normal_io) = (3u32, 30usize, default_threads, 600u64, false);
    let mut it = args;
    while let Some(a) = it.next() {
        match a.as_str() {
            "--version" | "-V" => return Ok(Parsed::Version),
            "--normal-io" => normal_io = true,
            "--root" => root = Some(PathBuf::from(it.next().ok_or("--root needs a value")?)),
            "--depth" => depth = number("--depth", it.next(), 1, |n| u32::try_from(n).ok())?,
            "--top" => top = number("--top", it.next(), 1, |n| usize::try_from(n).ok())?,
            "--threads" => threads = number("--threads", it.next(), 1, |n| usize::try_from(n).ok().filter(|t| *t <= 256))?,
            "--max-seconds" => max_seconds = number("--max-seconds", it.next(), 0, Some)?,
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    let root = root.ok_or("--root is required")?;
    match std::fs::metadata(&root) {
        Ok(m) if m.is_dir() => {}
        Ok(_) => return Err(format!("not a directory: {}", root.display())),
        Err(e) => return Err(format!("cannot read {}: {e}", root.display())),
    }
    Ok(Parsed::Run(Cli { opts: Options { root, depth, top, threads, max_seconds }, normal_io }))
}

/// Serialises the report; while it is over the cap, halves the two lists (smallest entries go first).
fn to_json(mut report: Report) -> String {
    loop {
        let json = serde_json::to_string(&report).expect("report serialises");
        let n = report.children.len().max(report.largest.len());
        if json.len() <= OUTPUT_CAP || n == 0 {
            return json;
        }
        report.trimmed = true;
        report.children.truncate(n / 2);
        report.largest.truncate(n / 2);
    }
}

fn main() {
    let cli = match parse(std::env::args().skip(1)) {
        Ok(Parsed::Version) => {
            println!("agentdeck-scan {} (schema 1)", env!("CARGO_PKG_VERSION"));
            return;
        }
        Ok(Parsed::Run(c)) => c,
        Err(msg) => {
            eprintln!("agentdeck-scan: {msg}\n{USAGE}");
            std::process::exit(2);
        }
    };
    if !cli.normal_io {
        winattr::enter_background_mode();
    }
    let cancel = AtomicBool::new(false);
    println!("{}", to_json(scan::run(&cli.opts, &cancel)));
}
