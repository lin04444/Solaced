-- Popularity: external ranking snapshots, the books they mention, statistics
-- derived from Solaced's own snapshot history, sync runs and internal signals.
CREATE TABLE chart_books (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  authors TEXT NOT NULL DEFAULT '[]',
  cover_url TEXT,
  first_published INTEGER,
  subjects TEXT NOT NULL DEFAULT '[]',
  languages TEXT NOT NULL DEFAULT '[]',
  isbn13 TEXT,
  pages INTEGER,
  edition_count INTEGER,
  publisher TEXT,
  description TEXT,
  source_url TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE ranking_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  list TEXT NOT NULL,
  period TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  source_published_at TEXT,
  item_count INTEGER NOT NULL
);
CREATE INDEX ranking_snapshots_list ON ranking_snapshots(provider, list, period, fetched_at);

CREATE TABLE ranking_entries (
  snapshot_id INTEGER NOT NULL REFERENCES ranking_snapshots(id) ON DELETE CASCADE,
  rank INTEGER NOT NULL,
  book_id TEXT NOT NULL REFERENCES chart_books(id),
  metrics TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (snapshot_id, rank)
);
CREATE INDEX ranking_entries_book ON ranking_entries(book_id);

CREATE TABLE sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('running', 'ok', 'error', 'skipped')),
  http_status INTEGER,
  items INTEGER,
  error TEXT
);
CREATE INDEX sync_runs_job ON sync_runs(job, started_at);

-- Aggregate, privacy-conscious signals for future Solaced charts. One row per
-- book, signal, day and environment; no user id is stored.
CREATE TABLE activity_daily (
  day TEXT NOT NULL,
  book_key TEXT NOT NULL,
  signal TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('production', 'development', 'simulation')),
  count INTEGER NOT NULL,
  PRIMARY KEY (day, book_key, signal, environment)
);
