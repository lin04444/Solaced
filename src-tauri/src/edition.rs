//! Replacing a book with a newer edition (webnovels that gain chapters).
//!
//! The library entry keeps its id, so progress, annotations, journal entries,
//! statistics, collections and per-book settings stay attached. Before anything
//! changes, the old file and all reader data are archived in a recoverable folder.
use crate::db::{self, Book};
use crate::error::{AppError, AppResult};
use crate::library::{fingerprint, strip_verbatim};
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditionResult {
    pub book: Book,
    pub archive_dir: String,
}

fn stamp() -> String {
    time::OffsetDateTime::now_utc()
        .format(time::macros::format_description!("[year][month][day]-[hour][minute][second]"))
        .unwrap_or_default()
}

/// Copies the current file and all reader data of `book` into `editions_dir`.
pub fn archive(conn: &rusqlite::Connection, book: &Book, editions_dir: &Path) -> AppResult<PathBuf> {
    let dir = editions_dir.join(format!("{}-{}", crate::net::sanitize_name(&book.title), stamp()));
    std::fs::create_dir_all(&dir).map_err(|_| AppError::new("storage", "The edition archive could not be created."))?;
    let src = Path::new(&book.file_path);
    if src.is_file() {
        let name = src.file_name().and_then(|s| s.to_str()).unwrap_or("book");
        let dest = dir.join(name);
        std::fs::copy(src, &dest)?;
        if fingerprint(&dest)?.0 != book.fingerprint {
            return Err(AppError::new("io", "The archived copy could not be verified; nothing was changed."));
        }
    }
    let data = serde_json::json!({
        "format": "solaced-edition-archive",
        "version": 1,
        "book": book,
        "annotations": db::list_annotations(conn, Some(&book.id))?,
        "records": db::list_records(conn, None, Some(&book.id))?,
    });
    let tmp = dir.join("reader-data.json.partial");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&data)?)?;
    std::fs::rename(&tmp, dir.join("reader-data.json"))?;
    Ok(dir)
}

/// Moves the newly imported edition (`new_id`) into the existing entry (`old_id`).
pub fn replace(
    conn: &rusqlite::Connection,
    covers_dir: &Path,
    editions_dir: &Path,
    old_id: &str,
    new_id: &str,
    take_new_cover: bool,
) -> AppResult<EditionResult> {
    if old_id == new_id {
        return Err(AppError::invalid("A book cannot replace itself."));
    }
    let old = db::get_book(conn, old_id)?;
    let new = db::get_book(conn, new_id)?;
    if !Path::new(&new.file_path).is_file() {
        return Err(AppError::new("missing", "The new edition's file could not be found."));
    }
    let archive_dir = archive(conn, &old, editions_dir)?;

    let mut b = old.clone();
    b.file_path = new.file_path.clone();
    b.fingerprint = new.fingerprint.clone();
    b.file_size = new.file_size;
    b.format = new.format.clone();
    b.managed = new.managed;
    b.missing = false;
    if !new.identifier.is_empty() {
        b.identifier = new.identifier.clone();
    }
    if !old.metadata_edited {
        // Publisher data may have changed (a new description, status, …); user edits never are.
        if !new.description.is_empty() { b.description = new.description.clone(); }
        if !new.published.is_empty() { b.published = new.published.clone(); }
        if !new.publisher.is_empty() { b.publisher = new.publisher.clone(); }
        if !new.language.is_empty() { b.language = new.language.clone(); }
    }
    let new_cover = covers_dir.join(format!("{new_id}.jpg"));
    if take_new_cover && new.has_cover && new_cover.is_file() {
        std::fs::rename(&new_cover, covers_dir.join(format!("{old_id}.jpg")))?;
        b.has_cover = true;
        b.cover_version += 1;
    }
    let tx = conn.unchecked_transaction()?;
    db::insert_book(&tx, &b)?;
    // The new entry was only a vehicle for the file: its own annotations (none
    // normally) and collections are merged before it is removed.
    tx.execute("UPDATE annotations SET book_id=?1 WHERE book_id=?2", [old_id, new_id])?;
    tx.execute("UPDATE records SET book_id=?1 WHERE book_id=?2", [old_id, new_id])?;
    tx.execute("INSERT OR IGNORE INTO collection_books (collection_id, book_id) SELECT collection_id, ?1 FROM collection_books WHERE book_id=?2", [old_id, new_id])?;
    db::delete_book(&tx, new_id)?;
    tx.commit()?;
    let _ = std::fs::remove_file(&new_cover);

    // The previous file is safe in the archive. A managed copy inside the
    // library is retired; a file the user keeps elsewhere is never touched.
    if old.managed && old.file_path != b.file_path && Path::new(&old.file_path).is_file() {
        let _ = std::fs::remove_file(&old.file_path);
    }
    crate::log::info(&format!("edition of “{}” replaced; archive at {}", b.title, archive_dir.display()));
    Ok(EditionResult { book: b, archive_dir: strip_verbatim(&archive_dir) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{Annotation, Record};

    #[test]
    fn replacing_keeps_identity_and_archives() {
        let dir = tempfile::tempdir().unwrap();
        let covers = dir.path().join("covers");
        let editions = dir.path().join("editions");
        std::fs::create_dir_all(&covers).unwrap();
        let old_file = dir.path().join("novel.epub");
        let new_file = dir.path().join("novel (2).epub");
        std::fs::write(&old_file, b"old edition").unwrap();
        std::fs::write(&new_file, b"new edition with more chapters").unwrap();
        let conn = db::open_memory().unwrap();
        let old = Book {
            id: "old".into(), title: "Long Story".into(), format: "epub".into(), file_path: old_file.to_string_lossy().into(),
            fingerprint: fingerprint(&old_file).unwrap().0, managed: true, status: "reading".into(), progress: 0.8,
            location: "epubcfi(/6/20!/4/2)".into(), settings: Some("{\"fontSize\":20}".into()), metadata_edited: true,
            description: "My own description".into(), ..Default::default()
        };
        let new = Book {
            id: "new".into(), title: "Long Story".into(), format: "epub".into(), file_path: new_file.to_string_lossy().into(),
            fingerprint: fingerprint(&new_file).unwrap().0, managed: true, status: "unread".into(), description: "Publisher text".into(),
            identifier: "urn:x:1".into(), ..Default::default()
        };
        db::insert_book(&conn, &old).unwrap();
        db::insert_book(&conn, &new).unwrap();
        db::save_annotation(&conn, &Annotation { id: "a".into(), book_id: "old".into(), kind: "note".into(), location: "x".into(), text: "t".into(), note: "n".into(), color: "".into(), chapter: "".into(), progress: 0.5, created_at: 1, updated_at: 1 }).unwrap();
        db::save_record(&conn, &Record { id: "j".into(), kind: "journal".into(), book_id: Some("old".into()), created_at: 1, updated_at: 1, data: serde_json::json!({}) }).unwrap();

        let r = replace(&conn, &covers, &editions, "old", "new", true).unwrap();
        assert_eq!(r.book.id, "old");
        assert_eq!(r.book.file_path, new_file.to_string_lossy());
        assert_eq!(r.book.progress, 0.8);
        assert_eq!(r.book.settings.as_deref(), Some("{\"fontSize\":20}"));
        assert_eq!(r.book.description, "My own description", "user edits survive");
        assert_eq!(r.book.identifier, "urn:x:1");
        assert!(db::get_book(&conn, "new").is_err());
        assert_eq!(db::list_annotations(&conn, Some("old")).unwrap().len(), 1);
        assert_eq!(db::list_records(&conn, None, Some("old")).unwrap().len(), 1);
        let archive = Path::new(&r.archive_dir);
        assert_eq!(std::fs::read(archive.join("novel.epub")).unwrap(), b"old edition");
        let data: serde_json::Value = serde_json::from_slice(&std::fs::read(archive.join("reader-data.json")).unwrap()).unwrap();
        assert_eq!(data["annotations"].as_array().unwrap().len(), 1);
        assert!(!old_file.exists(), "the managed old copy lives on only in the archive");
        assert!(replace(&conn, &covers, &editions, "old", "old", true).is_err());
    }
}
