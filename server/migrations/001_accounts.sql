-- Accounts, sessions and everything that belongs to one reader.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'reader' CHECK (role IN ('reader', 'admin')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  onboarding_completed_at INTEGER,
  preferences TEXT NOT NULL DEFAULT '{}',
  privacy TEXT NOT NULL DEFAULT '{"analytics":true}'
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  client TEXT NOT NULL DEFAULT ''
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

-- Development mail outbox: no mail provider is configured, so messages that
-- would be e-mailed (password resets) are kept here for the developer.
CREATE TABLE outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- A reader's library: books on their devices (by a stable key) and purchases.
CREATE TABLE library_items (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_key TEXT NOT NULL,
  title TEXT NOT NULL,
  authors TEXT NOT NULL DEFAULT '[]',
  cover_url TEXT,
  source TEXT NOT NULL DEFAULT 'device' CHECK (source IN ('device', 'purchase')),
  status TEXT NOT NULL DEFAULT 'unread',
  favourite INTEGER NOT NULL DEFAULT 0,
  subjects TEXT NOT NULL DEFAULT '[]',
  language TEXT,
  series TEXT,
  progress REAL NOT NULL DEFAULT 0,
  chapter TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  progress_updated_at INTEGER NOT NULL DEFAULT 0,
  opened_at INTEGER,
  finished_at INTEGER,
  added_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, book_key)
);

CREATE TABLE wishlist (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  edition_key TEXT NOT NULL,
  edition TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, edition_key)
);

CREATE TABLE feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_key TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('more', 'not_interested', 'save', 'hide')),
  meta TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX feedback_user ON feedback(user_id, created_at);

-- What the recommendation engine showed, so it can rotate and avoid repeats.
CREATE TABLE rec_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_key TEXT NOT NULL,
  title TEXT NOT NULL,
  section TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  shown_at INTEGER NOT NULL
);
CREATE INDEX rec_history_user ON rec_history(user_id, shown_at);
