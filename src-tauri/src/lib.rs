//! Solaced desktop shell: local storage, importing and file access for the reader.
mod backup;
mod db;
mod edition;
mod error;
mod library;
mod log;
mod meta;
mod net;

use db::{Annotation, Book, BookPatch, Collection, ProgressUpdate};
use error::{AppError, AppResult};
use library::{ImportContext, ImportOptions, ImportReport};
use rusqlite::Connection;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Emitter, Manager, State};

pub struct AppState {
    /// Ebook files Solaced was started with, handed to the interface once.
    launch: Mutex<Vec<String>>,
    db: Mutex<Connection>,
    db_path: PathBuf,
    data_dir: PathBuf,
    covers_dir: PathBuf,
    backgrounds_dir: PathBuf,
    backups_dir: PathBuf,
    default_library_dir: PathBuf,
    remote_covers_dir: PathBuf,
    downloads_dir: PathBuf,
    net: std::sync::Arc<net::Net>,
}

impl AppState {
    fn conn(&self) -> AppResult<std::sync::MutexGuard<'_, Connection>> {
        self.db.lock().map_err(|_| AppError::new("database", "The library database is busy."))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    data_dir: String,
    db_path: String,
    covers_dir: String,
    backgrounds_dir: String,
    backups_dir: String,
    log_path: String,
    default_library_dir: String,
    remote_covers_dir: String,
    schema_version: i64,
    platform: String,
}

#[tauri::command]
fn app_info(app: tauri::AppHandle, state: State<AppState>) -> AppResult<AppInfo> {
    let conn = state.conn()?;
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        data_dir: state.data_dir.to_string_lossy().into(),
        db_path: state.db_path.to_string_lossy().into(),
        covers_dir: state.covers_dir.to_string_lossy().into(),
        backgrounds_dir: state.backgrounds_dir.to_string_lossy().into(),
        backups_dir: state.backups_dir.to_string_lossy().into(),
        log_path: log::path().map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
        default_library_dir: state.default_library_dir.to_string_lossy().into(),
        remote_covers_dir: state.remote_covers_dir.to_string_lossy().into(),
        schema_version: db::schema_version(&conn)?,
        platform: std::env::consts::OS.into(),
    })
}

// ---------------- books ----------------

#[tauri::command]
fn list_books(state: State<AppState>) -> AppResult<Vec<Book>> {
    db::list_books(&*state.conn()?)
}

#[tauri::command]
fn update_book(state: State<AppState>, id: String, patch: BookPatch) -> AppResult<Book> {
    db::update_book(&*state.conn()?, &id, patch)
}

#[tauri::command]
fn save_progress(state: State<AppState>, id: String, update: ProgressUpdate) -> AppResult<()> {
    db::save_progress(&*state.conn()?, &id, &update)
}

/// Removes library entries. Files are only touched when `delete_files` is true,
/// which the UI sends only after an explicit confirmation; they go to the
/// recycle bin rather than being erased.
#[tauri::command]
fn remove_books(state: State<AppState>, ids: Vec<String>, delete_files: bool) -> AppResult<Vec<String>> {
    let conn = state.conn()?;
    let mut problems = vec![];
    for id in ids {
        let book = db::get_book(&conn, &id)?;
        if delete_files && Path::new(&book.file_path).is_file() {
            if let Err(e) = trash::delete(&book.file_path) {
                log::warn(&format!("could not move {} to trash: {e}", book.file_path));
                problems.push(format!("“{}” could not be moved to the recycle bin; the entry was kept.", book.title));
                continue;
            }
        }
        db::delete_book(&conn, &id)?;
        let _ = std::fs::remove_file(state.covers_dir.join(format!("{id}.jpg")));
    }
    Ok(problems)
}

#[tauri::command]
async fn import_paths(app: tauri::AppHandle, paths: Vec<String>, options: ImportOptions) -> AppResult<ImportReport> {
    let state = app.state::<AppState>();
    let db_path = state.db_path.clone();
    let covers = state.covers_dir.clone();
    let lib = state.default_library_dir.clone();
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || -> AppResult<ImportReport> {
        // A dedicated connection keeps the UI responsive during large imports (WAL mode).
        let conn = db::open(&db_path)?;
        let (files, unsupported) = library::collect_files(&paths);
        let mut report = ImportReport { unsupported, ..Default::default() };
        let total = files.len();
        let ctx = ImportContext { conn: &conn, covers_dir: &covers, default_library_dir: &lib };
        for (i, f) in files.iter().enumerate() {
            let _ = handle.emit("import-progress", serde_json::json!({ "done": i, "total": total, "current": f.file_name().map(|s| s.to_string_lossy().to_string()) }));
            library::import_one(&ctx, f, &options, &mut report);
        }
        let _ = handle.emit("import-progress", serde_json::json!({ "done": total, "total": total }));
        log::info(&format!("import: {} added, {} duplicates, {} failed", report.imported.len(), report.duplicates.len(), report.failed.len()));
        Ok(report)
    })
    .await
    .map_err(|_| AppError::new("io", "The import was interrupted."))?
}

fn book_path(state: &AppState, id: &str) -> AppResult<(Book, PathBuf)> {
    let book = db::get_book(&*state.conn()?, id)?;
    let path = PathBuf::from(&book.file_path);
    if !path.is_file() {
        let conn = state.conn()?;
        let _ = conn.execute("UPDATE books SET missing=1 WHERE id=?1", [id]);
        return Err(AppError::new("missing", "The book file could not be found. It may have been moved, renamed or be on a disconnected drive."));
    }
    Ok((book, path))
}

/// Raw bytes of a book file, resolved from the library — the frontend can
/// never ask for an arbitrary path.
#[tauri::command]
async fn read_book_file(app: tauri::AppHandle, id: String) -> AppResult<tauri::ipc::Response> {
    let state = app.state::<AppState>();
    let (_, path) = book_path(&state, &id)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || std::fs::read(path))
        .await
        .map_err(|_| AppError::new("io", "Reading was interrupted."))??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DecodedText {
    text: String,
    encoding: String,
}

#[tauri::command]
async fn read_book_text(app: tauri::AppHandle, id: String) -> AppResult<DecodedText> {
    let state = app.state::<AppState>();
    let (_, path) = book_path(&state, &id)?;
    tauri::async_runtime::spawn_blocking(move || -> AppResult<DecodedText> {
        let bytes = std::fs::read(path)?;
        let (text, enc) = meta::decode_text(&bytes);
        Ok(DecodedText { text, encoding: enc.to_string() })
    })
    .await
    .map_err(|_| AppError::new("io", "Reading was interrupted."))?
}

/// Grants the asset protocol access to one library book (used for streaming large PDFs).
#[tauri::command]
fn authorize_book(app: tauri::AppHandle, state: State<AppState>, id: String) -> AppResult<String> {
    let (_, path) = book_path(&state, &id)?;
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|_| AppError::new("permission", "The file could not be opened."))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn save_cover(state: State<AppState>, id: String, bytes: Vec<u8>) -> AppResult<Book> {
    library::save_cover_bytes(&state.covers_dir, &id, &bytes)?;
    let conn = state.conn()?;
    conn.execute("UPDATE books SET has_cover=1, cover_version=cover_version+1 WHERE id=?1", [&id])?;
    db::get_book(&conn, &id)
}

#[tauri::command]
fn set_cover_from_file(state: State<AppState>, id: String, path: String) -> AppResult<Book> {
    let md = std::fs::metadata(&path)?;
    if md.len() > 32 * 1024 * 1024 {
        return Err(AppError::invalid("The image is too large."));
    }
    let bytes = std::fs::read(&path)?;
    save_cover(state, id, bytes)
}

#[tauri::command]
fn remove_cover(state: State<AppState>, id: String) -> AppResult<Book> {
    let _ = std::fs::remove_file(state.covers_dir.join(format!("{id}.jpg")));
    let conn = state.conn()?;
    conn.execute("UPDATE books SET has_cover=0, cover_version=cover_version+1 WHERE id=?1", [&id])?;
    db::get_book(&conn, &id)
}

#[tauri::command]
fn check_missing(state: State<AppState>) -> AppResult<Vec<String>> {
    library::check_missing(&*state.conn()?)
}

#[tauri::command]
fn reconnect_book(state: State<AppState>, id: String, path: String, force: bool) -> AppResult<library::ReconnectResult> {
    library::reconnect(&*state.conn()?, &id, Path::new(&path), force)
}

#[tauri::command]
async fn relocate_library(app: tauri::AppHandle, new_dir: String) -> AppResult<usize> {
    let db_path = app.state::<AppState>().db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db::open(&db_path)?;
        library::relocate_managed(&conn, Path::new(&new_dir))
    })
    .await
    .map_err(|_| AppError::new("io", "Relocation was interrupted."))?
}

// ---------------- collections & annotations ----------------

#[tauri::command]
fn list_collections(state: State<AppState>) -> AppResult<Vec<Collection>> {
    db::list_collections(&*state.conn()?)
}
#[tauri::command]
fn save_collection(state: State<AppState>, collection: Collection) -> AppResult<()> {
    db::save_collection(&*state.conn()?, &collection)
}
#[tauri::command]
fn delete_collection(state: State<AppState>, id: String) -> AppResult<()> {
    db::delete_collection(&*state.conn()?, &id)
}
#[tauri::command]
fn list_annotations(state: State<AppState>, book_id: Option<String>) -> AppResult<Vec<Annotation>> {
    db::list_annotations(&*state.conn()?, book_id.as_deref())
}
#[tauri::command]
fn save_annotation(state: State<AppState>, annotation: Annotation) -> AppResult<()> {
    db::save_annotation(&*state.conn()?, &annotation)
}
#[tauri::command]
fn delete_annotation(state: State<AppState>, id: String) -> AppResult<()> {
    db::delete_annotation(&*state.conn()?, &id)
}

// ---------------- personal records ----------------

#[tauri::command]
fn list_records(state: State<AppState>, kind: Option<String>, book_id: Option<String>) -> AppResult<Vec<db::Record>> {
    db::list_records(&*state.conn()?, kind.as_deref(), book_id.as_deref())
}
#[tauri::command]
fn save_record(state: State<AppState>, record: db::Record) -> AppResult<()> {
    db::save_record(&*state.conn()?, &record)
}
#[tauri::command]
fn delete_record(state: State<AppState>, id: String) -> AppResult<()> {
    db::delete_record(&*state.conn()?, &id)
}

// ---------------- network: discovery, URL import, downloads ----------------

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| AppError::new("network", "The request was interrupted."))?
}

#[tauri::command]
async fn net_fetch_text(app: tauri::AppHandle, url: String, headers: Option<Vec<(String, String)>>) -> AppResult<net::FetchedText> {
    let n = app.state::<AppState>().net.clone();
    blocking(move || n.fetch_text(&url, &headers.unwrap_or_default())).await
}

#[tauri::command]
async fn net_probe(app: tauri::AppHandle, url: String) -> AppResult<net::Probe> {
    let n = app.state::<AppState>().net.clone();
    blocking(move || n.probe(&url)).await
}

/// Remote covers are cached on disk and shown through the asset protocol, so
/// the interface itself never loads anything from the network.
#[tauri::command]
async fn net_cache_image(app: tauri::AppHandle, url: String) -> AppResult<String> {
    let state = app.state::<AppState>();
    let n = state.net.clone();
    let dir = state.remote_covers_dir.clone();
    let p = blocking(move || n.cache_image(&url, &dir)).await?;
    Ok(p.to_string_lossy().to_string())
}

#[tauri::command]
async fn download_start(app: tauri::AppHandle, id: String, url: String, name: String, max_bytes: Option<u64>) -> AppResult<net::Downloaded> {
    let state = app.state::<AppState>();
    let n = state.net.clone();
    let dir = state.downloads_dir.clone();
    let handle = app.clone();
    let max = max_bytes.unwrap_or(net::MAX_DOWNLOAD_BYTES).min(net::MAX_DOWNLOAD_BYTES * 2);
    blocking(move || {
        let pid = id.clone();
        let r = n.download(&id, &url, &dir, &name, max, &|received, total| {
            let _ = handle.emit("download-progress", serde_json::json!({ "id": pid, "received": received, "total": total }));
        });
        match &r {
            Ok(d) => log::info(&format!("download {id}: {} bytes, {}", d.size, d.format)),
            Err(e) => log::warn(&format!("download {id} failed: {e}")),
        }
        r
    })
    .await
}

#[tauri::command]
fn download_cancel(state: State<AppState>, id: String) {
    state.net.cancel(&id);
}

/// Removes the temporary folder of a finished, failed or imported download.
#[tauri::command]
fn download_discard(state: State<AppState>, id: String) -> AppResult<()> {
    if !net::safe_id(&id) {
        return Err(AppError::invalid("Invalid download id."));
    }
    let dir = state.downloads_dir.join(&id);
    if dir.is_dir() {
        std::fs::remove_dir_all(dir)?;
    }
    Ok(())
}

/// Moves a finished download out of the temporary folder into a folder the user chose.
#[tauri::command]
fn download_keep(state: State<AppState>, id: String, dir: String) -> AppResult<String> {
    if !net::safe_id(&id) {
        return Err(AppError::invalid("Invalid download id."));
    }
    let work = state.downloads_dir.join(&id);
    let file = std::fs::read_dir(&work)?
        .flatten()
        .map(|e| e.path())
        .find(|p| p.is_file() && p.extension().is_some_and(|e| e != "part"))
        .ok_or_else(|| AppError::not_found("The downloaded file is no longer available."))?;
    let target_dir = PathBuf::from(dir);
    std::fs::create_dir_all(&target_dir).map_err(|_| AppError::new("storage", "The download folder is not available."))?;
    let name = file.file_name().and_then(|s| s.to_str()).unwrap_or("book").to_string();
    let mut dest = target_dir.join(&name);
    let mut i = 2;
    while dest.exists() {
        let p = Path::new(&name);
        dest = target_dir.join(format!("{} ({i}).{}", p.file_stem().and_then(|s| s.to_str()).unwrap_or("book"), p.extension().and_then(|s| s.to_str()).unwrap_or("")));
        i += 1;
    }
    if std::fs::rename(&file, &dest).is_err() {
        std::fs::copy(&file, &dest)?;
    }
    let _ = std::fs::remove_dir_all(work);
    Ok(library::strip_verbatim(&dest))
}

#[tauri::command]
fn replace_edition(state: State<AppState>, old_id: String, new_id: String, take_new_cover: bool) -> AppResult<edition::EditionResult> {
    let conn = state.conn()?;
    edition::replace(&conn, &state.covers_dir, &state.backups_dir.join("editions"), &old_id, &new_id, take_new_cover)
}

// ---------------- documents (settings, themes, profiles, chambers, audio) ----------------

#[tauri::command]
fn kv_all(state: State<AppState>) -> AppResult<serde_json::Map<String, serde_json::Value>> {
    db::kv_all(&*state.conn()?)
}
#[tauri::command]
fn kv_set(state: State<AppState>, key: String, value: serde_json::Value) -> AppResult<()> {
    db::kv_set(&*state.conn()?, &key, &value)
}

#[tauri::command]
fn clear_reading_history(state: State<AppState>) -> AppResult<()> {
    let conn = state.conn()?;
    conn.execute("UPDATE books SET opened_at=NULL, reading_seconds=0", [])?;
    conn.execute("DELETE FROM kv WHERE key='session'", [])?;
    Ok(())
}

// ---------------- backup ----------------

#[tauri::command]
fn create_backup(app: tauri::AppHandle, state: State<AppState>, dir: Option<String>, include_covers: bool) -> AppResult<String> {
    let dir = dir.map(PathBuf::from).unwrap_or_else(|| state.backups_dir.clone());
    let v = app.package_info().version.to_string();
    backup::write(&*state.conn()?, &state.covers_dir, &dir, include_covers, &v, "backup")
}

#[tauri::command]
fn inspect_backup(path: String) -> AppResult<backup::BackupSummary> {
    backup::summarize(Path::new(&path))
}

/// Restores a validated backup. A safety backup of the current data is
/// always written first, so nothing is ever silently lost.
#[tauri::command]
fn restore_backup(app: tauri::AppHandle, state: State<AppState>, path: String, mode: String) -> AppResult<String> {
    let b = backup::read(Path::new(&path))?;
    let conn = state.conn()?;
    let v = app.package_info().version.to_string();
    let safety = backup::write(&conn, &state.covers_dir, &state.backups_dir, true, &v, "before-restore")?;
    backup::restore(&conn, &state.covers_dir, b, &mode)?;
    log::info(&format!("restored backup {path} ({mode}); safety copy at {safety}"));
    Ok(safety)
}

// ---------------- user-chosen files ----------------

const TEXT_EXPORT_EXT: &[&str] = &["json", "md", "txt"];
const AUDIO_EXT: &[&str] = &["mp3", "ogg", "oga", "opus", "flac", "wav", "m4a", "aac", "webm"];
const IMAGE_EXT: &[&str] = &["jpg", "jpeg", "png", "webp", "gif", "avif"];

fn ext_of(p: &Path) -> String {
    p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase()
}

/// Writes exports (annotations, themes, profiles, chambers) to a path the
/// user picked in a save dialog. Restricted to plain text formats.
#[tauri::command]
fn write_text_file(path: String, contents: String) -> AppResult<()> {
    let p = Path::new(&path);
    if !TEXT_EXPORT_EXT.contains(&ext_of(p).as_str()) {
        return Err(AppError::invalid("Exports can only be saved as .json, .md or .txt files."));
    }
    std::fs::write(p, contents)?;
    Ok(())
}

#[tauri::command]
fn read_text_file(path: String) -> AppResult<String> {
    let p = Path::new(&path);
    if ext_of(p) != "json" {
        return Err(AppError::invalid("Only .json configuration files can be imported."));
    }
    if std::fs::metadata(p)?.len() > 8 * 1024 * 1024 {
        return Err(AppError::invalid("The file is too large."));
    }
    Ok(std::fs::read_to_string(p)?)
}

/// Allows the asset protocol to stream one audio file the user selected.
#[tauri::command]
fn authorize_media(app: tauri::AppHandle, path: String) -> AppResult<bool> {
    let p = Path::new(&path);
    if !AUDIO_EXT.contains(&ext_of(p).as_str()) {
        return Err(AppError::invalid("Unsupported audio format."));
    }
    if !p.is_file() {
        return Ok(false);
    }
    app.asset_protocol_scope()
        .allow_file(p)
        .map_err(|_| AppError::new("permission", "The audio file could not be opened."))?;
    Ok(true)
}

/// Copies a user image into Solaced's own backgrounds folder.
#[tauri::command]
fn import_background(state: State<AppState>, path: String) -> AppResult<String> {
    let p = Path::new(&path);
    let ext = ext_of(p);
    if !IMAGE_EXT.contains(&ext.as_str()) {
        return Err(AppError::invalid("Unsupported image format."));
    }
    if std::fs::metadata(p)?.len() > 64 * 1024 * 1024 {
        return Err(AppError::invalid("The image is too large."));
    }
    std::fs::create_dir_all(&state.backgrounds_dir)?;
    let dest = state.backgrounds_dir.join(format!("{}.{ext}", uuid::Uuid::new_v4()));
    std::fs::copy(p, &dest)?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
async fn list_system_fonts() -> AppResult<Vec<String>> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        let mut names: Vec<String> = db
            .faces()
            .filter_map(|f| f.families.first().map(|(n, _)| n.clone()))
            .filter(|n| !n.starts_with('.') && !n.starts_with('@'))
            .collect();
        names.sort_by_key(|n| n.to_lowercase());
        names.dedup();
        names
    })
    .await
    .map_err(|_| AppError::new("io", "Fonts could not be listed."))
}

#[tauri::command]
fn log_message(level: String, message: String) {
    let msg: String = message.chars().take(4000).collect();
    match level.as_str() {
        "error" => log::error(&msg),
        "warn" => log::warn(&msg),
        _ => log::info(&msg),
    }
}


// ---------------- external links, launch files, watched folders ----------------

/// Hosts whose pages Solaced may open in the system browser: official catalogue,
/// preview and retailer pages only. Everything else stays closed.
const EXTERNAL_HOSTS: &[&str] = &[
    "books.google.com", "play.google.com", "www.google.com", "books.googleusercontent.com",
    "openlibrary.org", "archive.org",
    "www.gutenberg.org", "gutenberg.org",
    "standardebooks.org",
    "j-novel.club", "www.wuxiaworld.com", "wuxiaworld.com",
    "publizon.com", "www.publizon.com", "bookwire.de", "www.bookwire.de", "streetlib.com", "www.streetlib.com",
    "cantook.com", "www.cantook.com", "libri.de", "www.libri.de",
    "console.cloud.google.com", "developers.google.com",
    "retailer-api.dev.wedobooks.io", "www.bookwire.net", "cantook-cloud-partners-documentation-prod.pages.dev", "streetlib.helpscoutdocs.com",
];

fn external_allowed(url: &url::Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|h| EXTERNAL_HOSTS.iter().any(|a| h.eq_ignore_ascii_case(a)))
}

/// Open an official page (store, preview, provider documentation) in the default browser.
#[tauri::command]
fn open_external(app: tauri::AppHandle, url: String) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;
    let parsed = url::Url::parse(&url).map_err(|_| AppError::invalid("Invalid address."))?;
    if !external_allowed(&parsed) {
        return Err(AppError::invalid("Solaced only opens official store and catalogue pages."));
    }
    app.opener().open_url(parsed.as_str(), None::<&str>).map_err(|e| AppError::new("io", &format!("The browser could not be opened: {e}")))
}

const OPENABLE: &[&str] = &["epub", "pdf", "txt", "md", "markdown", "html", "htm"];

/// Ebook files passed on the command line (Windows "Open with", double-click on an .epub).
fn ebook_args(args: &[String]) -> Vec<String> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_file() && p.extension().and_then(|e| e.to_str()).is_some_and(|e| OPENABLE.contains(&e.to_ascii_lowercase().as_str())))
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

#[tauri::command]
fn launch_paths(state: State<AppState>) -> Vec<String> {
    std::mem::take(&mut *state.launch.lock().unwrap_or_else(|e| e.into_inner()))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct FolderFile { path: String, modified: i64, size: u64 }

/// New ebook files in a folder the reader chose to watch. Only EPUB (and PDF when
/// asked) directly inside the folder; partial downloads and hidden files are skipped.
#[tauri::command]
async fn scan_folder(dir: String, since: i64, include_pdf: bool) -> AppResult<Vec<FolderFile>> {
    blocking(move || {
        let path = std::path::PathBuf::from(&dir);
        if !path.is_dir() {
            return Err(AppError::new("notFound", "The watched folder no longer exists."));
        }
        let mut out = Vec::new();
        for e in std::fs::read_dir(&path)?.flatten().take(5000) {
            let p = e.path();
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || name.starts_with('~') {
                continue;
            }
            let ext = p.extension().and_then(|x| x.to_str()).map(|x| x.to_ascii_lowercase()).unwrap_or_default();
            if !(ext == "epub" || (include_pdf && ext == "pdf")) {
                continue;
            }
            let Ok(meta) = e.metadata() else { continue };
            if !meta.is_file() || meta.len() == 0 || meta.len() > net::MAX_DOWNLOAD_BYTES {
                continue;
            }
            let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0);
            // A file still being written by a browser is left for the next scan.
            if modified <= since || chrono_now_ms() - modified < 3000 {
                continue;
            }
            out.push(FolderFile { path: p.to_string_lossy().into_owned(), modified, size: meta.len() });
        }
        Ok(out)
    })
    .await
}

fn chrono_now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let paths = app.path();
    let data_dir = paths.app_data_dir()?;
    let log_dir = paths.app_log_dir().unwrap_or_else(|_| data_dir.join("logs"));
    log::init(log_dir);
    std::fs::create_dir_all(&data_dir)?;
    let default_library_dir = paths
        .document_dir()
        .map(|d| d.join("Solaced Library"))
        .unwrap_or_else(|_| data_dir.join("Library"));
    let db_path = data_dir.join("solaced.sqlite3");
    let conn = db::open(&db_path).map_err(|e| {
        log::error(&format!("database open failed: {e}"));
        e
    })?;
    let downloads_dir = data_dir.join("downloads");
    // Partial downloads from an earlier session can be resumed; anything older than a week is cleared.
    if let Ok(entries) = std::fs::read_dir(&downloads_dir) {
        for e in entries.flatten() {
            let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|d| d.as_secs() > 7 * 86400);
            if old {
                let _ = std::fs::remove_dir_all(e.path());
            }
        }
    }
    let state = AppState {
        launch: Mutex::new(ebook_args(&std::env::args().collect::<Vec<_>>())),
        net: std::sync::Arc::new(net::Net::new(&app.package_info().version.to_string())),
        remote_covers_dir: paths.app_cache_dir().unwrap_or_else(|_| data_dir.join("cache")).join("remote-covers"),
        downloads_dir,
        db: Mutex::new(conn),
        covers_dir: data_dir.join("covers"),
        backgrounds_dir: data_dir.join("backgrounds"),
        backups_dir: data_dir.join("backups"),
        db_path,
        data_dir,
        default_library_dir,
    };
    // Covers and imported backgrounds are served read-only through the asset protocol.
    let scope = app.asset_protocol_scope();
    let _ = scope.allow_directory(&state.covers_dir, true);
    let _ = scope.allow_directory(&state.backgrounds_dir, true);
    let _ = std::fs::create_dir_all(&state.remote_covers_dir);
    let _ = scope.allow_directory(&state.remote_covers_dir, true);
    app.manage(state);
    // The window starts hidden and the interface shows it after its first render.
    // Should that never happen (a script failure), show it anyway.
    if let Some(window) = app.get_webview_window("main") {
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(4));
            if !window.is_visible().unwrap_or(true) {
                log::warn("interface did not show the window; showing it now");
                let _ = window.show();
            }
        });
    }
    log::info(&format!("Solaced {} started", app.package_info().version));
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // A second launch (double-click on an .epub while Solaced is open) hands its files to this window.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let files = ebook_args(&args);
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            if !files.is_empty() {
                let _ = app.emit("open-files", files);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(setup)
        .invoke_handler(tauri::generate_handler![
            app_info,
            open_external,
            launch_paths,
            scan_folder,
            list_books,
            update_book,
            save_progress,
            remove_books,
            import_paths,
            read_book_file,
            read_book_text,
            authorize_book,
            save_cover,
            set_cover_from_file,
            remove_cover,
            check_missing,
            reconnect_book,
            relocate_library,
            list_collections,
            save_collection,
            delete_collection,
            list_annotations,
            save_annotation,
            delete_annotation,
            kv_all,
            kv_set,
            clear_reading_history,
            create_backup,
            inspect_backup,
            restore_backup,
            write_text_file,
            read_text_file,
            authorize_media,
            import_background,
            list_system_fonts,
            log_message,
            list_records,
            save_record,
            delete_record,
            net_fetch_text,
            net_probe,
            net_cache_image,
            download_start,
            download_cancel,
            download_discard,
            download_keep,
            replace_edition,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Solaced");
}

#[cfg(test)]
mod shell_tests {
    use super::*;

    #[test]
    fn only_official_https_pages_open_externally() {
        let ok = |u: &str| external_allowed(&url::Url::parse(u).unwrap());
        assert!(ok("https://play.google.com/store/books/details?id=abc"));
        assert!(ok("https://books.google.com/books?id=abc&printsec=frontcover"));
        assert!(!ok("http://play.google.com/store"));
        assert!(!ok("https://evil.example/play.google.com"));
        assert!(!ok("https://play.google.com.evil.example/"));
        assert!(!ok("https://user:pw@play.google.com/"));
        assert!(!ok("file:///C:/Windows/system32/calc.exe"));
    }

    #[test]
    fn launch_arguments_keep_only_existing_ebooks() {
        let dir = std::env::temp_dir().join(format!("solaced-args-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let book = dir.join("A Book.epub");
        std::fs::write(&book, b"x").unwrap();
        let exe = dir.join("notes.exe");
        std::fs::write(&exe, b"x").unwrap();
        let args = vec!["solaced".into(), "--flag".into(), book.to_string_lossy().into(), exe.to_string_lossy().into(), dir.join("missing.epub").to_string_lossy().into()];
        assert_eq!(ebook_args(&args), vec![book.to_string_lossy().to_string()]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
