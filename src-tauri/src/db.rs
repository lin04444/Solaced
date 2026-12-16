//! SQLite persistence: schema migrations and typed queries.
use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// Ordered list of migrations. Index + 1 is the schema version.
const MIGRATIONS: &[&str] = &[
    // v1 — initial schema
    r#"
    CREATE TABLE books (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        author TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        language TEXT NOT NULL DEFAULT '',
        published TEXT NOT NULL DEFAULT '',
        publisher TEXT NOT NULL DEFAULT '',
        series TEXT NOT NULL DEFAULT '',
        series_index REAL,
        identifier TEXT NOT NULL DEFAULT '',
        format TEXT NOT NULL,
        file_path TEXT NOT NULL,
        managed INTEGER NOT NULL DEFAULT 0,
        fingerprint TEXT NOT NULL,
        file_size INTEGER NOT NULL DEFAULT 0,
        has_cover INTEGER NOT NULL DEFAULT 0,
        cover_version INTEGER NOT NULL DEFAULT 0,
        added_at INTEGER NOT NULL,
        opened_at INTEGER,
        status TEXT NOT NULL DEFAULT 'unread',
        favorite INTEGER NOT NULL DEFAULT 0,
        progress REAL NOT NULL DEFAULT 0,
        location TEXT NOT NULL DEFAULT '',
        chapter TEXT NOT NULL DEFAULT '',
        reading_seconds INTEGER NOT NULL DEFAULT 0,
        profile_id TEXT,
        settings TEXT,
        missing INTEGER NOT NULL DEFAULT 0,
        metadata_edited INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX books_fingerprint ON books(fingerprint);
    CREATE TABLE collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL
    );
    CREATE TABLE collection_books (
        collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        PRIMARY KEY (collection_id, book_id)
    );
    CREATE TABLE annotations (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        location TEXT NOT NULL,
        text TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '',
        chapter TEXT NOT NULL DEFAULT '',
        progress REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE INDEX annotations_book ON annotations(book_id);
    CREATE TABLE kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    "#,
    // v2 — per-book personal records (reading sessions, journal entries,
    // characters, timeline events). `data` is a JSON document owned by the UI.
    r#"
    CREATE TABLE records (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        book_id TEXT REFERENCES books(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        data TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX records_kind_book ON records(kind, book_id);
    "#,
];

pub fn open(path: &Path) -> AppResult<Connection> {
    let conn = Connection::open(path)?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=4000;",
    )?;
    migrate(&conn)?;
    Ok(conn)
}

#[cfg(test)]
pub fn open_memory() -> AppResult<Connection> {
    let conn = Connection::open_in_memory()?;
    conn.execute_batch("PRAGMA foreign_keys=ON;")?;
    migrate(&conn)?;
    Ok(conn)
}

pub fn schema_version(conn: &Connection) -> AppResult<i64> {
    Ok(conn.query_row("PRAGMA user_version", [], |r| r.get(0))?)
}

fn migrate(conn: &Connection) -> AppResult<()> {
    let current = schema_version(conn)? as usize;
    if current > MIGRATIONS.len() {
        return Err(AppError::new(
            "migration",
            "This library was created by a newer version of Solaced. Please update the application.",
        ));
    }
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(current) {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(sql).map_err(|e| {
            crate::log::error(&format!("migration {} failed: {e}", i + 1));
            AppError::new("migration", "The library database could not be upgraded.")
        })?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
        crate::log::info(&format!("database migrated to v{}", i + 1));
    }
    Ok(())
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Book {
    pub id: String,
    pub title: String,
    pub author: String,
    pub description: String,
    pub language: String,
    pub published: String,
    pub publisher: String,
    pub series: String,
    pub series_index: Option<f64>,
    pub identifier: String,
    pub format: String,
    pub file_path: String,
    pub managed: bool,
    pub fingerprint: String,
    pub file_size: i64,
    pub has_cover: bool,
    pub cover_version: i64,
    pub added_at: i64,
    pub opened_at: Option<i64>,
    pub status: String,
    pub favorite: bool,
    pub progress: f64,
    pub location: String,
    pub chapter: String,
    pub reading_seconds: i64,
    pub profile_id: Option<String>,
    pub settings: Option<String>,
    pub missing: bool,
    pub metadata_edited: bool,
}

const BOOK_COLS: &str = "id,title,author,description,language,published,publisher,series,series_index,identifier,format,file_path,managed,fingerprint,file_size,has_cover,cover_version,added_at,opened_at,status,favorite,progress,location,chapter,reading_seconds,profile_id,settings,missing,metadata_edited";

fn row_book(r: &Row) -> rusqlite::Result<Book> {
    Ok(Book {
        id: r.get(0)?,
        title: r.get(1)?,
        author: r.get(2)?,
        description: r.get(3)?,
        language: r.get(4)?,
        published: r.get(5)?,
        publisher: r.get(6)?,
        series: r.get(7)?,
        series_index: r.get(8)?,
        identifier: r.get(9)?,
        format: r.get(10)?,
        file_path: r.get(11)?,
        managed: r.get(12)?,
        fingerprint: r.get(13)?,
        file_size: r.get(14)?,
        has_cover: r.get(15)?,
        cover_version: r.get(16)?,
        added_at: r.get(17)?,
        opened_at: r.get(18)?,
        status: r.get(19)?,
        favorite: r.get(20)?,
        progress: r.get(21)?,
        location: r.get(22)?,
        chapter: r.get(23)?,
        reading_seconds: r.get(24)?,
        profile_id: r.get(25)?,
        settings: r.get(26)?,
        missing: r.get(27)?,
        metadata_edited: r.get(28)?,
    })
}

pub fn list_books(conn: &Connection) -> AppResult<Vec<Book>> {
    let mut st = conn.prepare(&format!("SELECT {BOOK_COLS} FROM books"))?;
    let rows = st.query_map([], row_book)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get_book(conn: &Connection, id: &str) -> AppResult<Book> {
    conn.query_row(
        &format!("SELECT {BOOK_COLS} FROM books WHERE id=?1"),
        [id],
        row_book,
    )
    .optional()?
    .ok_or_else(|| AppError::not_found("This book is no longer in the library."))
}

pub fn find_by_fingerprint(conn: &Connection, fp: &str) -> AppResult<Option<Book>> {
    Ok(conn
        .query_row(
            &format!("SELECT {BOOK_COLS} FROM books WHERE fingerprint=?1 LIMIT 1"),
            [fp],
            row_book,
        )
        .optional()?)
}

/// Inserts or updates a book in place. Never `INSERT OR REPLACE`: SQLite
/// implements REPLACE as delete + insert, and the delete would cascade to the
/// book's annotations, collection memberships and journal.
pub fn insert_book(conn: &Connection, b: &Book) -> AppResult<()> {
    let updates = BOOK_COLS.split(',').skip(1).map(|c| format!("{c}=excluded.{c}")).collect::<Vec<_>>().join(",");
    conn.execute(
        &format!("INSERT INTO books ({BOOK_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,?28,?29) ON CONFLICT(id) DO UPDATE SET {updates}"),
        params![
            b.id, b.title, b.author, b.description, b.language, b.published, b.publisher,
            b.series, b.series_index, b.identifier, b.format, b.file_path, b.managed,
            b.fingerprint, b.file_size, b.has_cover, b.cover_version, b.added_at, b.opened_at,
            b.status, b.favorite, b.progress, b.location, b.chapter, b.reading_seconds,
            b.profile_id, b.settings, b.missing, b.metadata_edited
        ],
    )?;
    Ok(())
}

/// Fields of a book the frontend may change. Everything is optional;
/// absent fields are left untouched.
#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BookPatch {
    pub title: Option<String>,
    pub author: Option<String>,
    pub description: Option<String>,
    pub language: Option<String>,
    pub published: Option<String>,
    pub publisher: Option<String>,
    pub series: Option<String>,
    pub series_index: Option<Option<f64>>,
    pub status: Option<String>,
    pub favorite: Option<bool>,
    pub profile_id: Option<Option<String>>,
    pub settings: Option<Option<String>>,
    pub metadata_edited: Option<bool>,
    pub opened_at: Option<Option<i64>>,
    pub reading_seconds: Option<i64>,
}

const STATUSES: &[&str] = &["unread", "reading", "finished", "onhold", "archived"];

pub fn update_book(conn: &Connection, id: &str, p: BookPatch) -> AppResult<Book> {
    let mut b = get_book(conn, id)?;
    if let Some(v) = p.title {
        let v = v.trim().to_string();
        if v.is_empty() {
            return Err(AppError::invalid("A title cannot be empty."));
        }
        b.title = v;
    }
    if let Some(v) = p.author { b.author = v.trim().to_string(); }
    if let Some(v) = p.description { b.description = v; }
    if let Some(v) = p.language { b.language = v.trim().to_string(); }
    if let Some(v) = p.published { b.published = v.trim().to_string(); }
    if let Some(v) = p.publisher { b.publisher = v.trim().to_string(); }
    if let Some(v) = p.series { b.series = v.trim().to_string(); }
    if let Some(v) = p.series_index { b.series_index = v; }
    if let Some(v) = p.status {
        if !STATUSES.contains(&v.as_str()) {
            return Err(AppError::invalid("Unknown reading status."));
        }
        b.status = v;
    }
    if let Some(v) = p.favorite { b.favorite = v; }
    if let Some(v) = p.profile_id { b.profile_id = v; }
    if let Some(v) = p.settings { b.settings = v; }
    if let Some(v) = p.metadata_edited { b.metadata_edited = v; }
    if let Some(v) = p.opened_at { b.opened_at = v; }
    if let Some(v) = p.reading_seconds { b.reading_seconds = v.max(0); }
    insert_book(conn, &b)?;
    Ok(b)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressUpdate {
    pub location: String,
    pub progress: f64,
    pub chapter: String,
    pub seconds_delta: i64,
}

pub fn save_progress(conn: &Connection, id: &str, u: &ProgressUpdate) -> AppResult<()> {
    let progress = if u.progress.is_finite() { u.progress.clamp(0.0, 1.0) } else { 0.0 };
    let n = conn.execute(
        "UPDATE books SET location=?2, progress=?3, chapter=?4, reading_seconds=reading_seconds+?5, opened_at=?6,
         status=CASE WHEN status='unread' THEN 'reading' ELSE status END WHERE id=?1",
        params![id, u.location, progress, u.chapter, u.seconds_delta.clamp(0, 3600), now_ms()],
    )?;
    if n == 0 {
        return Err(AppError::not_found("Book not found."));
    }
    Ok(())
}

pub fn delete_book(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM books WHERE id=?1", [id])?;
    Ok(())
}

// ---------- collections ----------

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub book_ids: Vec<String>,
}

pub fn list_collections(conn: &Connection) -> AppResult<Vec<Collection>> {
    let mut st = conn.prepare("SELECT id,name,created_at FROM collections ORDER BY name COLLATE NOCASE")?;
    let mut cols: Vec<Collection> = st
        .query_map([], |r| {
            Ok(Collection { id: r.get(0)?, name: r.get(1)?, created_at: r.get(2)?, book_ids: vec![] })
        })?
        .collect::<Result<_, _>>()?;
    let mut st = conn.prepare("SELECT book_id FROM collection_books WHERE collection_id=?1")?;
    for c in cols.iter_mut() {
        c.book_ids = st.query_map([&c.id], |r| r.get(0))?.collect::<Result<_, _>>()?;
    }
    Ok(cols)
}

pub fn save_collection(conn: &Connection, c: &Collection) -> AppResult<()> {
    let name = c.name.trim();
    if name.is_empty() {
        return Err(AppError::invalid("A collection needs a name."));
    }
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO collections (id,name,created_at) VALUES (?1,?2,?3) ON CONFLICT(id) DO UPDATE SET name=excluded.name",
        params![c.id, name, c.created_at],
    )?;
    tx.execute("DELETE FROM collection_books WHERE collection_id=?1", [&c.id])?;
    for b in &c.book_ids {
        tx.execute(
            "INSERT OR IGNORE INTO collection_books (collection_id, book_id) SELECT ?1, id FROM books WHERE id=?2",
            params![c.id, b],
        )?;
    }
    tx.commit()?;
    Ok(())
}

pub fn delete_collection(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM collections WHERE id=?1", [id])?;
    Ok(())
}

// ---------- annotations ----------

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Annotation {
    pub id: String,
    pub book_id: String,
    pub kind: String,
    pub location: String,
    pub text: String,
    pub note: String,
    pub color: String,
    pub chapter: String,
    pub progress: f64,
    pub created_at: i64,
    pub updated_at: i64,
}

fn row_annotation(r: &Row) -> rusqlite::Result<Annotation> {
    Ok(Annotation {
        id: r.get(0)?,
        book_id: r.get(1)?,
        kind: r.get(2)?,
        location: r.get(3)?,
        text: r.get(4)?,
        note: r.get(5)?,
        color: r.get(6)?,
        chapter: r.get(7)?,
        progress: r.get(8)?,
        created_at: r.get(9)?,
        updated_at: r.get(10)?,
    })
}

const ANN_COLS: &str = "id,book_id,kind,location,text,note,color,chapter,progress,created_at,updated_at";

pub fn list_annotations(conn: &Connection, book_id: Option<&str>) -> AppResult<Vec<Annotation>> {
    let rows = if let Some(b) = book_id {
        let mut st = conn.prepare(&format!("SELECT {ANN_COLS} FROM annotations WHERE book_id=?1 ORDER BY progress, created_at"))?;
        let r = st.query_map([b], row_annotation)?.collect::<Result<Vec<_>, _>>()?;
        r
    } else {
        let mut st = conn.prepare(&format!("SELECT {ANN_COLS} FROM annotations ORDER BY book_id, progress"))?;
        let r = st.query_map([], row_annotation)?.collect::<Result<Vec<_>, _>>()?;
        r
    };
    Ok(rows)
}

pub fn save_annotation(conn: &Connection, a: &Annotation) -> AppResult<()> {
    if !["bookmark", "highlight", "note"].contains(&a.kind.as_str()) {
        return Err(AppError::invalid("Unknown annotation type."));
    }
    conn.execute(
        &format!("INSERT INTO annotations ({ANN_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,location=excluded.location,text=excluded.text,note=excluded.note,color=excluded.color,chapter=excluded.chapter,progress=excluded.progress,updated_at=excluded.updated_at"),
        params![a.id, a.book_id, a.kind, a.location, a.text, a.note, a.color, a.chapter, a.progress, a.created_at, a.updated_at],
    )?;
    Ok(())
}

pub fn delete_annotation(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM annotations WHERE id=?1", [id])?;
    Ok(())
}

// ---------- personal records ----------

pub const RECORD_KINDS: &[&str] = &["session", "journal", "character", "event"];
const MAX_RECORD_BYTES: usize = 256 * 1024;

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub id: String,
    pub kind: String,
    pub book_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub data: serde_json::Value,
}

fn row_record(r: &Row) -> rusqlite::Result<Record> {
    let data: String = r.get(5)?;
    Ok(Record {
        id: r.get(0)?,
        kind: r.get(1)?,
        book_id: r.get(2)?,
        created_at: r.get(3)?,
        updated_at: r.get(4)?,
        data: serde_json::from_str(&data).unwrap_or(serde_json::Value::Null),
    })
}

pub fn list_records(conn: &Connection, kind: Option<&str>, book_id: Option<&str>) -> AppResult<Vec<Record>> {
    let mut st = conn.prepare(
        "SELECT id,kind,book_id,created_at,updated_at,data FROM records
         WHERE (?1 IS NULL OR kind=?1) AND (?2 IS NULL OR book_id=?2) ORDER BY created_at",
    )?;
    let rows = st.query_map(params![kind, book_id], row_record)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn save_record(conn: &Connection, r: &Record) -> AppResult<()> {
    if !RECORD_KINDS.contains(&r.kind.as_str()) {
        return Err(AppError::invalid("Unknown record type."));
    }
    if r.id.is_empty() || r.id.len() > 100 {
        return Err(AppError::invalid("Invalid record id."));
    }
    let data = serde_json::to_string(&r.data)?;
    if data.len() > MAX_RECORD_BYTES {
        return Err(AppError::invalid("This entry is too long."));
    }
    conn.execute(
        "INSERT INTO records (id,kind,book_id,created_at,updated_at,data) VALUES (?1,?2,?3,?4,?5,?6)
         ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, book_id=excluded.book_id, updated_at=excluded.updated_at, data=excluded.data",
        params![r.id, r.kind, r.book_id, r.created_at, r.updated_at, data],
    )?;
    Ok(())
}

pub fn delete_record(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM records WHERE id=?1", [id])?;
    Ok(())
}

// ---------- key/value documents (settings, themes, profiles, chambers…) ----------

pub fn kv_get(conn: &Connection, key: &str) -> AppResult<Option<serde_json::Value>> {
    let v: Option<String> = conn
        .query_row("SELECT value FROM kv WHERE key=?1", [key], |r| r.get(0))
        .optional()?;
    match v {
        Some(s) => Ok(Some(serde_json::from_str(&s)?)),
        None => Ok(None),
    }
}

pub fn kv_set(conn: &Connection, key: &str, value: &serde_json::Value) -> AppResult<()> {
    conn.execute(
        "INSERT INTO kv (key,value) VALUES (?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![key, serde_json::to_string(value)?],
    )?;
    Ok(())
}

pub fn kv_all(conn: &Connection) -> AppResult<serde_json::Map<String, serde_json::Value>> {
    let mut st = conn.prepare("SELECT key,value FROM kv")?;
    let mut map = serde_json::Map::new();
    let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    for row in rows {
        let (k, v) = row?;
        if let Ok(val) = serde_json::from_str(&v) {
            map.insert(k, val);
        }
    }
    Ok(map)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(id: &str) -> Book {
        Book {
            id: id.into(),
            title: "A Quiet Book".into(),
            format: "epub".into(),
            file_path: "/tmp/x.epub".into(),
            fingerprint: format!("fp-{id}"),
            status: "unread".into(),
            added_at: now_ms(),
            ..Default::default()
        }
    }

    #[test]
    fn migrations_and_books_roundtrip() {
        let c = open_memory().unwrap();
        assert_eq!(schema_version(&c).unwrap(), MIGRATIONS.len() as i64);
        insert_book(&c, &sample("a")).unwrap();
        let b = get_book(&c, "a").unwrap();
        assert_eq!(b.title, "A Quiet Book");
        assert!(find_by_fingerprint(&c, "fp-a").unwrap().is_some());
        let b = update_book(&c, "a", BookPatch { favorite: Some(true), status: Some("finished".into()), ..Default::default() }).unwrap();
        assert!(b.favorite);
        assert_eq!(b.status, "finished");
        assert!(update_book(&c, "a", BookPatch { status: Some("bogus".into()), ..Default::default() }).is_err());
        assert!(update_book(&c, "a", BookPatch { title: Some("  ".into()), ..Default::default() }).is_err());
    }

    #[test]
    fn progress_marks_reading_and_clamps() {
        let c = open_memory().unwrap();
        insert_book(&c, &sample("a")).unwrap();
        save_progress(&c, "a", &ProgressUpdate { location: "epubcfi(/6/4!/4/2)".into(), progress: 1.7, chapter: "I".into(), seconds_delta: 30 }).unwrap();
        let b = get_book(&c, "a").unwrap();
        assert_eq!(b.status, "reading");
        assert_eq!(b.progress, 1.0);
        assert_eq!(b.reading_seconds, 30);
        assert_eq!(b.location, "epubcfi(/6/4!/4/2)");
        assert!(b.opened_at.is_some());
    }

    #[test]
    fn collections_and_annotations_cascade() {
        let c = open_memory().unwrap();
        insert_book(&c, &sample("a")).unwrap();
        save_collection(&c, &Collection { id: "c".into(), name: "Russians".into(), created_at: 1, book_ids: vec!["a".into(), "ghost".into()] }).unwrap();
        assert_eq!(list_collections(&c).unwrap()[0].book_ids, vec!["a".to_string()]);
        let a = Annotation { id: "n".into(), book_id: "a".into(), kind: "note".into(), location: "x".into(), text: "t".into(), note: "n".into(), color: "".into(), chapter: "".into(), progress: 0.1, created_at: 1, updated_at: 1 };
        save_annotation(&c, &a).unwrap();
        assert_eq!(list_annotations(&c, Some("a")).unwrap().len(), 1);
        delete_book(&c, "a").unwrap();
        assert!(list_annotations(&c, None).unwrap().is_empty());
        assert!(list_collections(&c).unwrap()[0].book_ids.is_empty());
    }

    #[test]
    fn records_roundtrip_and_cascade() {
        let c = open_memory().unwrap();
        insert_book(&c, &sample("a")).unwrap();
        let r = Record { id: "r1".into(), kind: "journal".into(), book_id: Some("a".into()), created_at: 1, updated_at: 1, data: serde_json::json!({"text": "A theory"}) };
        save_record(&c, &r).unwrap();
        save_record(&c, &Record { id: "s1".into(), kind: "session".into(), ..r.clone() }).unwrap();
        assert!(save_record(&c, &Record { kind: "bogus".into(), ..r.clone() }).is_err());
        assert_eq!(list_records(&c, Some("journal"), Some("a")).unwrap().len(), 1);
        assert_eq!(list_records(&c, None, None).unwrap().len(), 2);
        save_record(&c, &Record { data: serde_json::json!({"text": "Revised"}), updated_at: 2, ..r.clone() }).unwrap();
        assert_eq!(list_records(&c, Some("journal"), None).unwrap()[0].data["text"], "Revised");
        delete_book(&c, "a").unwrap();
        assert!(list_records(&c, None, None).unwrap().is_empty());
    }

    #[test]
    fn kv_roundtrip() {
        let c = open_memory().unwrap();
        kv_set(&c, "settings", &serde_json::json!({"a": 1})).unwrap();
        assert_eq!(kv_get(&c, "settings").unwrap().unwrap()["a"], 1);
        assert!(kv_get(&c, "missing").unwrap().is_none());
    }
}

#[cfg(test)]
mod regression_tests {
    use super::*;
    /// 1.0.x lost annotations and collection memberships whenever a book was updated.
    #[test]
    fn updating_a_book_keeps_its_annotations_and_collections() {
        let c = open_memory().unwrap();
        insert_book(&c, &Book { id: "a".into(), title: "T".into(), format: "epub".into(), file_path: "/x".into(), fingerprint: "f".into(), status: "unread".into(), ..Default::default() }).unwrap();
        save_annotation(&c, &Annotation { id: "n".into(), book_id: "a".into(), kind: "note".into(), location: "x".into(), text: "t".into(), note: "n".into(), color: "".into(), chapter: "".into(), progress: 0.1, created_at: 1, updated_at: 1 }).unwrap();
        save_collection(&c, &Collection { id: "c".into(), name: "C".into(), created_at: 1, book_ids: vec!["a".into()] }).unwrap();
        update_book(&c, "a", BookPatch { favorite: Some(true), ..Default::default() }).unwrap();
        insert_book(&c, &get_book(&c, "a").unwrap()).unwrap();
        assert_eq!(list_annotations(&c, Some("a")).unwrap().len(), 1);
        assert_eq!(list_collections(&c).unwrap()[0].book_ids.len(), 1);
        assert!(get_book(&c, "a").unwrap().favorite);
    }
}
