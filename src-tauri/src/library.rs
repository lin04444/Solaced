//! Importing, file management, covers and missing-file handling.
use crate::db::{self, Book};
use crate::error::{AppError, AppResult};
use crate::meta;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// Hard limit for a single imported book file.
pub const MAX_BOOK_BYTES: u64 = 2 * 1024 * 1024 * 1024;

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ImportOptions {
    /// "managed" copies files into the library directory, "referenced" keeps them in place.
    pub mode: String,
    pub library_dir: Option<String>,
    /// "skip" or "keep"
    pub duplicates: String,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub imported: Vec<Book>,
    pub duplicates: Vec<Duplicate>,
    pub failed: Vec<Failure>,
    pub unsupported: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Duplicate {
    pub path: String,
    pub existing_id: String,
    pub title: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Failure {
    pub path: String,
    pub reason: String,
}

/// Fast, stable content fingerprint: size + SHA-256 of three 1 MB windows.
/// Good enough to recognise the same file again without hashing gigabytes.
pub fn fingerprint(path: &Path) -> AppResult<(String, u64)> {
    let mut f = std::fs::File::open(path)?;
    let size = f.metadata()?.len();
    let mut h = Sha256::new();
    h.update(size.to_le_bytes());
    const W: u64 = 1024 * 1024;
    let mut buf = vec![0u8; W as usize];
    let offsets: Vec<u64> = if size <= 3 * W { vec![0] } else { vec![0, size / 2 - W / 2, size - W] };
    for off in offsets {
        f.seek(SeekFrom::Start(off))?;
        let mut taken = 0usize;
        let limit = if size <= 3 * W { size as usize } else { W as usize };
        while taken < limit {
            let want = (limit - taken).min(buf.len());
            let n = f.read(&mut buf[..want])?;
            if n == 0 {
                break;
            }
            h.update(&buf[..n]);
            taken += n;
        }
    }
    Ok((hex::encode(&h.finalize()[..16]), size))
}

/// Expand files and folders into a list of candidate book files.
pub fn collect_files(paths: &[String]) -> (Vec<PathBuf>, usize) {
    let mut out = Vec::new();
    let mut unsupported = 0;
    for p in paths {
        let path = PathBuf::from(p);
        if path.is_dir() {
            for entry in walkdir::WalkDir::new(&path)
                .max_depth(12)
                .follow_links(false)
                .into_iter()
                .filter_entry(|e| !e.file_name().to_string_lossy().starts_with('.'))
                .flatten()
            {
                if entry.file_type().is_file() {
                    if meta::detect_format(entry.path()).is_some() {
                        out.push(entry.into_path());
                    }
                }
            }
        } else if meta::detect_format(&path).is_some() {
            out.push(path);
        } else {
            unsupported += 1;
        }
    }
    out.sort();
    out.dedup();
    (out, unsupported)
}

fn unique_destination(dir: &Path, file_name: &str) -> PathBuf {
    let candidate = dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let p = Path::new(file_name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("book");
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
    for i in 2..10_000 {
        let name = if ext.is_empty() { format!("{stem} ({i})") } else { format!("{stem} ({i}).{ext}") };
        let c = dir.join(name);
        if !c.exists() {
            return c;
        }
    }
    dir.join(format!("{}-{}", uuid::Uuid::new_v4(), file_name))
}

pub fn save_cover_bytes(covers_dir: &Path, id: &str, bytes: &[u8]) -> AppResult<()> {
    let img = image::load_from_memory(bytes).map_err(|_| AppError::invalid("The cover image could not be decoded."))?;
    let img = if img.height() > 900 { img.resize(10_000, 900, image::imageops::FilterType::Lanczos3) } else { img };
    std::fs::create_dir_all(covers_dir)?;
    let rgb = img.to_rgb8();
    let mut out = std::fs::File::create(covers_dir.join(format!("{id}.jpg")))?;
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 86);
    enc.encode_image(&rgb).map_err(|_| AppError::new("io", "The cover could not be saved."))?;
    Ok(())
}

pub struct ImportContext<'a> {
    pub conn: &'a Connection,
    pub covers_dir: &'a Path,
    pub default_library_dir: &'a Path,
}

pub fn import_one(ctx: &ImportContext, path: &Path, opts: &ImportOptions, report: &mut ImportReport) {
    let display = path.to_string_lossy().to_string();
    let result = (|| -> AppResult<Option<Book>> {
        let format = meta::detect_format(path).ok_or_else(|| AppError::invalid("Unsupported format."))?;
        let md = std::fs::metadata(path)?;
        if md.len() == 0 {
            return Err(AppError::new("corrupt", "The file is empty."));
        }
        if md.len() > MAX_BOOK_BYTES {
            return Err(AppError::new("tooLarge", "The file is larger than 2 GB."));
        }
        let (fp, size) = fingerprint(path)?;
        if opts.duplicates != "keep" {
            if let Some(existing) = db::find_by_fingerprint(ctx.conn, &fp)? {
                report.duplicates.push(Duplicate { path: display.clone(), existing_id: existing.id, title: existing.title });
                return Ok(None);
            }
        }
        let m = meta::extract(path, format)?;
        let id = uuid::Uuid::new_v4().to_string();
        let managed = opts.mode == "managed";
        let file_path = if managed {
            let dir = opts.library_dir.as_ref().map(PathBuf::from).unwrap_or_else(|| ctx.default_library_dir.to_path_buf());
            std::fs::create_dir_all(&dir).map_err(|_| AppError::new("storage", "The library folder is not available."))?;
            let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("book");
            let dest = unique_destination(&dir, name);
            std::fs::copy(path, &dest)?;
            dest
        } else {
            std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
        };
        let mut has_cover = false;
        if let Some(c) = &m.cover {
            has_cover = save_cover_bytes(ctx.covers_dir, &id, c).is_ok();
        }
        let book = Book {
            id,
            title: m.title,
            author: m.author,
            description: m.description,
            language: m.language,
            published: m.published,
            publisher: m.publisher,
            series: m.series,
            series_index: m.series_index,
            identifier: m.identifier,
            format: format.to_string(),
            file_path: strip_verbatim(&file_path),
            managed,
            fingerprint: fp,
            file_size: size as i64,
            has_cover,
            cover_version: 1,
            added_at: db::now_ms(),
            status: "unread".into(),
            ..Default::default()
        };
        db::insert_book(ctx.conn, &book)?;
        Ok(Some(book))
    })();
    match result {
        Ok(Some(b)) => report.imported.push(b),
        Ok(None) => {}
        Err(e) => {
            crate::log::warn(&format!("import failed for {display}: {e}"));
            report.failed.push(Failure { path: display, reason: e.message });
        }
    }
}

/// `canonicalize` on Windows yields `\\?\C:\…`; keep paths readable.
pub fn strip_verbatim(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    s.strip_prefix(r"\\?\").map(|x| x.to_string()).unwrap_or(s)
}

pub fn check_missing(conn: &Connection) -> AppResult<Vec<String>> {
    let books = db::list_books(conn)?;
    let mut missing = vec![];
    for b in books {
        let is_missing = !Path::new(&b.file_path).is_file();
        if is_missing != b.missing {
            conn.execute("UPDATE books SET missing=?2 WHERE id=?1", rusqlite::params![b.id, is_missing])?;
        }
        if is_missing {
            missing.push(b.id);
        }
    }
    Ok(missing)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReconnectResult {
    pub book: Book,
    pub matches: bool,
}

/// Point a library entry at a new file location. If the fingerprint differs
/// the caller must confirm with `force`.
pub fn reconnect(conn: &Connection, id: &str, new_path: &Path, force: bool) -> AppResult<ReconnectResult> {
    let mut b = db::get_book(conn, id)?;
    if !new_path.is_file() {
        return Err(AppError::not_found("The selected file does not exist."));
    }
    let (fp, size) = fingerprint(new_path)?;
    let matches = fp == b.fingerprint;
    if !matches && !force {
        return Ok(ReconnectResult { book: b, matches });
    }
    b.file_path = strip_verbatim(&std::fs::canonicalize(new_path).unwrap_or_else(|_| new_path.to_path_buf()));
    b.fingerprint = fp;
    b.file_size = size as i64;
    b.missing = false;
    // The reconnected file lives wherever the user keeps it: Solaced no longer manages it.
    b.managed = false;
    db::insert_book(conn, &b)?;
    Ok(ReconnectResult { book: b, matches })
}

/// Move all managed book files into a new library directory.
pub fn relocate_managed(conn: &Connection, new_dir: &Path) -> AppResult<usize> {
    std::fs::create_dir_all(new_dir).map_err(|_| AppError::new("storage", "The new library folder cannot be created."))?;
    let mut moved = 0;
    for mut b in db::list_books(conn)?.into_iter().filter(|b| b.managed && !b.missing) {
        let src = PathBuf::from(&b.file_path);
        if src.parent() == Some(new_dir) {
            continue;
        }
        let name = src.file_name().and_then(|s| s.to_str()).unwrap_or("book").to_string();
        let dest = unique_destination(new_dir, &name);
        if std::fs::rename(&src, &dest).is_err() {
            // Different volume: copy, verify, then remove the old managed copy.
            std::fs::copy(&src, &dest)?;
            if fingerprint(&dest)?.0 != b.fingerprint {
                let _ = std::fs::remove_file(&dest);
                return Err(AppError::new("io", format!("Copy verification failed for “{}”.", b.title)));
            }
            std::fs::remove_file(&src)?;
        }
        b.file_path = strip_verbatim(&dest);
        db::insert_book(conn, &b)?;
        moved += 1;
    }
    Ok(moved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn import_managed_detects_duplicates_and_missing() {
        let dir = tempfile::tempdir().unwrap();
        let lib = dir.path().join("lib");
        let covers = dir.path().join("covers");
        let src = dir.path().join("src");
        std::fs::create_dir_all(src.join("nested")).unwrap();
        std::fs::write(src.join("one.txt"), "Chapter 1\n\nIt was quiet.").unwrap();
        std::fs::write(src.join("nested/two.md"), "# Two\n\nText").unwrap();
        std::fs::write(src.join("ignore.docx"), "x").unwrap();
        std::fs::write(src.join("empty.txt"), "").unwrap();
        let conn = db::open_memory().unwrap();
        let ctx = ImportContext { conn: &conn, covers_dir: &covers, default_library_dir: &lib };
        let opts = ImportOptions { mode: "managed".into(), library_dir: None, duplicates: "skip".into() };
        let (files, unsupported) = collect_files(&[src.to_string_lossy().to_string()]);
        assert_eq!(unsupported, 0);
        assert_eq!(files.len(), 3);
        let mut report = ImportReport::default();
        for f in &files {
            import_one(&ctx, f, &opts, &mut report);
        }
        assert_eq!(report.imported.len(), 2);
        assert_eq!(report.failed.len(), 1); // the empty file
        assert!(report.imported.iter().all(|b| b.managed && Path::new(&b.file_path).starts_with(&lib)));
        let two = report.imported.iter().find(|b| b.format == "md").unwrap();
        assert_eq!(two.title, "Two");

        // Importing again is detected as duplicate.
        let mut again = ImportReport::default();
        import_one(&ctx, &src.join("one.txt"), &opts, &mut again);
        assert_eq!(again.duplicates.len(), 1);

        // Missing file detection and reconnecting.
        let one = report.imported.iter().find(|b| b.format == "txt").unwrap().clone();
        std::fs::remove_file(&one.file_path).unwrap();
        assert_eq!(check_missing(&conn).unwrap(), vec![one.id.clone()]);
        let r = reconnect(&conn, &one.id, &src.join("one.txt"), false).unwrap();
        assert!(r.matches);
        assert!(check_missing(&conn).unwrap().is_empty());
        let r = reconnect(&conn, &one.id, &src.join("nested/two.md"), false).unwrap();
        assert!(!r.matches);

        // Relocation moves managed files only.
        let lib2 = dir.path().join("lib2");
        let moved = relocate_managed(&conn, &lib2).unwrap();
        assert_eq!(moved, 1); // only "two"; "one" became a referenced file when reconnected
        assert!(src.join("one.txt").is_file(), "user files outside the library are never moved");
    }

    #[test]
    fn fingerprint_is_stable_and_sensitive() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.bin");
        let data: Vec<u8> = (0..5_000_000u32).map(|i| (i % 251) as u8).collect();
        std::fs::write(&a, &data).unwrap();
        let (f1, s) = fingerprint(&a).unwrap();
        assert_eq!(s, 5_000_000);
        assert_eq!(f1, fingerprint(&a).unwrap().0);
        let mut d2 = data.clone();
        d2[2_500_000] ^= 1;
        std::fs::write(&a, &d2).unwrap();
        assert_ne!(f1, fingerprint(&a).unwrap().0);
    }
}
