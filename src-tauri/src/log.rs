//! Minimal local technical log. Written to `<app log dir>/solaced.log`,
//! rotated once it grows beyond 2 MB. Never leaves the machine.
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();
static LOCK: Mutex<()> = Mutex::new(());
const MAX_SIZE: u64 = 2 * 1024 * 1024;

pub fn init(dir: PathBuf) {
    let _ = std::fs::create_dir_all(&dir);
    let _ = LOG_PATH.set(dir.join("solaced.log"));
}

pub fn path() -> Option<PathBuf> {
    LOG_PATH.get().cloned()
}

fn write(level: &str, msg: &str) {
    let Some(path) = LOG_PATH.get() else {
        eprintln!("[{level}] {msg}");
        return;
    };
    let _guard = LOCK.lock();
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.len() > MAX_SIZE {
            let _ = std::fs::rename(path, path.with_extension("log.1"));
        }
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let now = time::OffsetDateTime::now_utc();
        let stamp = now
            .format(&time::format_description::well_known::Rfc3339)
            .unwrap_or_default();
        let _ = writeln!(f, "{stamp} [{level}] {msg}");
    }
}

pub fn info(msg: &str) {
    write("info", msg)
}
pub fn warn(msg: &str) {
    write("warn", msg)
}
pub fn error(msg: &str) {
    write("error", msg)
}
