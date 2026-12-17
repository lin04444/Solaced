-- Commerce: catalogue of sellable test products, carts, orders, payments,
-- fulfilment, entitlements and refunds. All amounts are integers in minor units.
CREATE TABLE products (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('original', 'public_domain', 'catalogue')),
  title TEXT NOT NULL,
  authors TEXT NOT NULL DEFAULT '[]',
  edition TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL DEFAULT 'epub',
  language TEXT,
  description TEXT NOT NULL DEFAULT '',
  cover_url TEXT,
  isbn TEXT,
  price_minor INTEGER NOT NULL CHECK (price_minor >= 0),
  currency TEXT NOT NULL,
  -- Where the readable file comes from: 'generated' (original Solaced test text),
  -- 'gutenberg:<id>' (public domain), or NULL when no licensed file exists.
  file_source TEXT,
  distributor TEXT NOT NULL DEFAULT 'mock',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE cart_items (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  added_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, product_id)
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL,
  payment_mode TEXT NOT NULL,
  currency TEXT NOT NULL,
  subtotal_minor INTEGER NOT NULL,
  tax_minor INTEGER NOT NULL,
  total_minor INTEGER NOT NULL,
  tax_label TEXT NOT NULL DEFAULT '',
  provider_ref TEXT,
  failure_code TEXT,
  failure_message TEXT,
  scenario TEXT,
  resolve_at INTEGER,
  simulated INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  paid_at INTEGER,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX orders_user ON orders(user_id, created_at);

CREATE TABLE order_items (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  title TEXT NOT NULL,
  unit_minor INTEGER NOT NULL,
  PRIMARY KEY (order_id, product_id)
);

-- Every payment-side event: provider webhooks and simulated events alike.
-- event_id is unique, so a duplicate delivery is recorded once and ignored.
CREATE TABLE payment_events (
  event_id TEXT PRIMARY KEY,
  order_id TEXT,
  provider TEXT NOT NULL,
  type TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  received_at INTEGER NOT NULL
);
CREATE INDEX payment_events_order ON payment_events(order_id);

CREATE TABLE fulfilments (
  order_id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'fulfilled', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  distributor TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE entitlements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  order_id TEXT NOT NULL REFERENCES orders(id),
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  readable INTEGER NOT NULL,
  simulated INTEGER NOT NULL DEFAULT 1,
  granted_at INTEGER NOT NULL,
  revoked_at INTEGER,
  UNIQUE (user_id, product_id, order_id)
);
CREATE INDEX entitlements_user ON entitlements(user_id);

CREATE TABLE refunds (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  amount_minor INTEGER NOT NULL,
  status TEXT NOT NULL,
  provider_ref TEXT,
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- Short-lived, single-use download tokens for entitled files.
CREATE TABLE download_tokens (
  token_hash TEXT PRIMARY KEY,
  entitlement_id TEXT NOT NULL REFERENCES entitlements(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

-- Settings of the mock distributor (development only).
CREATE TABLE mock_distributor (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  available INTEGER NOT NULL DEFAULT 1,
  fail_next INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 400
);
INSERT INTO mock_distributor (id) VALUES (1);
