//! Versioned local backups of library metadata, progress, annotations and settings.
//! Book files themselves are never part of a backup (only optionally their covers).
use crate::db::{self, Annotation, Book, Collection, Record};
use crate::error::{AppError, AppResult};
use base64::Engine;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

pub const FORMAT: &str = "solaced-backup";
pub const VERSION: u32 = 1;
const MAX_BACKUP_BYTES: u64 = 1024 * 1024 * 1024;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    pub format: String,
    pub version: u32,
    pub created_at: i64,
    pub app_version: String,
    pub books: Vec<Book>,
    pub collections: Vec<Collection>,
    pub annotations: Vec<Annotation>,
    pub kv: serde_json::Map<String, serde_json::Value>,
    /// Reading sessions, journal entries, characters and timeline events (2.0+).
    #[serde(default)]
    pub records: Vec<Record>,
    /// book id -> base64 JPEG
    #[serde(default)]
    pub covers: BTreeMap<String, String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
    pub path: String,
    pub created_at: i64,
    pub app_version: String,
    pub version: u32,
    pub books: usize,
    pub collections: usize,
    pub annotations: usize,
    pub records: usize,
    pub settings_keys: Vec<String>,
    pub covers: usize,
}

/// The settings key that holds API keys; never written to backups.
pub const SECRETS_KEY: &str = "secrets";

pub fn build(conn: &Connection, covers_dir: &Path, include_covers: bool, app_version: &str) -> AppResult<Backup> {
    let books = db::list_books(conn)?;
    let mut covers = BTreeMap::new();
    if include_covers {
        for b in books.iter().filter(|b| b.has_cover) {
            if let Ok(bytes) = std::fs::read(covers_dir.join(format!("{}.jpg", b.id))) {
                covers.insert(b.id.clone(), base64::engine::general_purpose::STANDARD.encode(bytes));
            }
        }
    }
    Ok(Backup {
        format: FORMAT.into(),
        version: VERSION,
        created_at: db::now_ms(),
        app_version: app_version.into(),
        books,
        collections: db::list_collections(conn)?,
        annotations: db::list_annotations(conn, None)?,
        // API keys stay on this computer; a backup may be copied elsewhere.
        kv: db::kv_all(conn)?.into_iter().filter(|(k, _)| k != SECRETS_KEY).collect(),
        records: db::list_records(conn, None, None)?,
        covers,
    })
}

pub fn write(conn: &Connection, covers_dir: &Path, dir: &Path, include_covers: bool, app_version: &str, label: &str) -> AppResult<String> {
    let backup = build(conn, covers_dir, include_covers, app_version)?;
    std::fs::create_dir_all(dir).map_err(|_| AppError::new("storage", "The backup folder is not available."))?;
    let stamp = time::OffsetDateTime::now_utc()
        .format(time::macros::format_description!("[year][month][day]-[hour][minute][second]"))
        .unwrap_or_default();
    let path = dir.join(format!("solaced-{label}-{stamp}.json"));
    let tmp = path.with_extension("json.partial");
    std::fs::write(&tmp, serde_json::to_vec(&backup)?)?;
    std::fs::rename(&tmp, &path)?;
    Ok(path.to_string_lossy().to_string())
}

pub fn read(path: &Path) -> AppResult<Backup> {
    let md = std::fs::metadata(path)?;
    if md.len() > MAX_BACKUP_BYTES {
        return Err(AppError::invalid("This backup file is unreasonably large."));
    }
    let bytes = std::fs::read(path)?;
    let v: serde_json::Value = serde_json::from_slice(&bytes)
        .map_err(|_| AppError::invalid("This file is not a Solaced backup (it is not valid JSON)."))?;
    if v.get("format").and_then(|f| f.as_str()) != Some(FORMAT) {
        return Err(AppError::invalid("This file is not a Solaced backup."));
    }
    let version = v.get("version").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
    if version == 0 || version > VERSION {
        return Err(AppError::invalid("This backup was made by a newer version of Solaced."));
    }
    let b: Backup = serde_json::from_value(v)
        .map_err(|e| AppError::invalid(format!("The backup is incomplete or damaged ({e}).")))?;
    validate(&b)?;
    Ok(b)
}

fn validate(b: &Backup) -> AppResult<()> {
    let ids: std::collections::HashSet<&str> = b.books.iter().map(|x| x.id.as_str()).collect();
    if ids.len() != b.books.len() {
        return Err(AppError::invalid("The backup contains duplicate book entries."));
    }
    if b.books.iter().any(|x| x.id.is_empty() || x.title.is_empty() || x.file_path.is_empty()) {
        return Err(AppError::invalid("The backup contains incomplete book entries."));
    }
    if b.annotations.iter().any(|a| !ids.contains(a.book_id.as_str())) {
        return Err(AppError::invalid("The backup contains annotations for unknown books."));
    }
    if b.records.iter().any(|r| r.book_id.as_deref().is_some_and(|id| !ids.contains(id))) {
        return Err(AppError::invalid("The backup contains journal entries for unknown books."));
    }
    Ok(())
}

pub fn summarize(path: &Path) -> AppResult<BackupSummary> {
    let b = read(path)?;
    Ok(BackupSummary {
        path: path.to_string_lossy().to_string(),
        created_at: b.created_at,
        app_version: b.app_version,
        version: b.version,
        books: b.books.len(),
        collections: b.collections.len(),
        annotations: b.annotations.len(),
        records: b.records.len(),
        settings_keys: b.kv.keys().cloned().collect(),
        covers: b.covers.len(),
    })
}

/// mode: "replace" clears current data first (callers must make a safety backup);
/// "merge" only adds entries that do not exist yet and never overwrites.
pub fn restore(conn: &Connection, covers_dir: &Path, b: Backup, mode: &str) -> AppResult<()> {
    let tx = conn.unchecked_transaction()?;
    if mode == "replace" {
        tx.execute_batch("DELETE FROM records; DELETE FROM annotations; DELETE FROM collection_books; DELETE FROM collections; DELETE FROM books; DELETE FROM kv WHERE key <> 'secrets';")?;
    } else if mode != "merge" {
        return Err(AppError::invalid("Unknown restore mode."));
    }
    let existing: std::collections::HashSet<String> = db::list_books(&tx)?.into_iter().map(|b| b.id).collect();
    for book in &b.books {
        if mode == "merge" && existing.contains(&book.id) {
            continue;
        }
        let mut book = book.clone();
        book.missing = !Path::new(&book.file_path).is_file();
        db::insert_book(&tx, &book)?;
    }
    let existing_cols: std::collections::HashSet<String> = db::list_collections(&tx)?.into_iter().map(|c| c.id).collect();
    for c in &b.collections {
        if mode == "merge" && existing_cols.contains(&c.id) {
            continue;
        }
        db::save_collection(&tx, c)?;
    }
    let existing_ann: std::collections::HashSet<String> = db::list_annotations(&tx, None)?.into_iter().map(|a| a.id).collect();
    for a in &b.annotations {
        if mode == "merge" && existing_ann.contains(&a.id) {
            continue;
        }
        db::save_annotation(&tx, a)?;
    }
    let existing_rec: std::collections::HashSet<String> = db::list_records(&tx, None, None)?.into_iter().map(|r| r.id).collect();
    for r in &b.records {
        if mode == "merge" && existing_rec.contains(&r.id) {
            continue;
        }
        db::save_record(&tx, r)?;
    }
    for (k, v) in &b.kv {
        if mode == "merge" && db::kv_get(&tx, k)?.is_some() {
            continue;
        }
        db::kv_set(&tx, k, v)?;
    }
    tx.commit()?;
    std::fs::create_dir_all(covers_dir)?;
    for (id, data) in &b.covers {
        let target = covers_dir.join(format!("{id}.jpg"));
        if mode == "merge" && target.exists() {
            continue;
        }
        if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(data) {
            if image::guess_format(&bytes).is_ok() && !id.contains(['/', '\\', '.']) {
                let _ = std::fs::write(target, bytes);
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_roundtrip_replace_and_merge() {
        let dir = tempfile::tempdir().unwrap();
        let covers = dir.path().join("covers");
        let conn = db::open_memory().unwrap();
        let book = Book { id: "b1".into(), title: "T".into(), format: "txt".into(), file_path: "/nowhere/t.txt".into(), fingerprint: "f".into(), status: "reading".into(), progress: 0.42, location: "epubcfi(/6/2!/4)".into(), ..Default::default() };
        db::insert_book(&conn, &book).unwrap();
        db::save_annotation(&conn, &Annotation { id: "a1".into(), book_id: "b1".into(), kind: "highlight".into(), location: "x".into(), text: "quiet".into(), note: String::new(), color: "yellow".into(), chapter: String::new(), progress: 0.4, created_at: 1, updated_at: 1 }).unwrap();
        db::kv_set(&conn, "settings", &serde_json::json!({"uiTheme": "dark"})).unwrap();
        let path = write(&conn, &covers, dir.path(), true, "1.0.0", "backup").unwrap();
        let s = summarize(Path::new(&path)).unwrap();
        assert_eq!((s.books, s.annotations), (1, 1));

        let fresh = db::open_memory().unwrap();
        db::kv_set(&fresh, "settings", &serde_json::json!({"uiTheme": "light"})).unwrap();
        restore(&fresh, &covers, read(Path::new(&path)).unwrap(), "merge").unwrap();
        assert_eq!(db::kv_get(&fresh, "settings").unwrap().unwrap()["uiTheme"], "light", "merge never overwrites");
        let b = db::get_book(&fresh, "b1").unwrap();
        assert!(b.missing);
        assert_eq!(b.progress, 0.42);
        restore(&fresh, &covers, read(Path::new(&path)).unwrap(), "replace").unwrap();
        assert_eq!(db::kv_get(&fresh, "settings").unwrap().unwrap()["uiTheme"], "dark");
        assert_eq!(db::list_annotations(&fresh, None).unwrap().len(), 1);
    }

    #[test]
    fn rejects_invalid_backups() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("x.json");
        std::fs::write(&p, "{\"format\":\"something-else\"}").unwrap();
        assert!(read(&p).is_err());
        std::fs::write(&p, "not json").unwrap();
        assert!(read(&p).is_err());
        std::fs::write(&p, format!("{{\"format\":\"{FORMAT}\",\"version\":99}}")).unwrap();
        assert!(read(&p).unwrap_err().message.contains("newer"));
        std::fs::write(&p, format!("{{\"format\":\"{FORMAT}\",\"version\":1,\"createdAt\":0,\"appVersion\":\"1\",\"books\":[],\"collections\":[],\"annotations\":[{{\"id\":\"a\",\"bookId\":\"zz\",\"kind\":\"note\",\"location\":\"\",\"text\":\"\",\"note\":\"\",\"color\":\"\",\"chapter\":\"\",\"progress\":0,\"createdAt\":0,\"updatedAt\":0}}],\"kv\":{{}}}}")).unwrap();
        assert!(read(&p).unwrap_err().message.contains("unknown books"));
    }
}
