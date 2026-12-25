CREATE TABLE IF NOT EXISTS shops (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_en TEXT,
  pin_hash TEXT NOT NULL,
  default_eta_min INTEGER NOT NULL DEFAULT 7,
  google_review_url TEXT,
  theme TEXT NOT NULL DEFAULT 'balawait',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  display_number INTEGER NOT NULL,
  business_date TEXT NOT NULL,
  status TEXT NOT NULL,
  eta_min INTEGER NOT NULL,
  lang TEXT NOT NULL DEFAULT 'ar',
  rating INTEGER,
  rated_at TEXT,
  created_at TEXT NOT NULL,
  preparing_at TEXT,
  ready_at TEXT,
  collected_at TEXT,
  cancelled_at TEXT,
  status_changed_at TEXT,
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_shop_date ON orders (shop_id, business_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_token ON orders (token);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id TEXT NOT NULL,
  order_id TEXT,
  type TEXT NOT NULL,
  at TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_events_order ON events (order_id, type);

CREATE TABLE IF NOT EXISTS daily_stats (
  shop_id TEXT NOT NULL,
  business_date TEXT NOT NULL,
  scans INTEGER NOT NULL DEFAULT 0,
  page_opens INTEGER NOT NULL DEFAULT 0,
  board_version INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (shop_id, business_date)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_order ON push_subscriptions (order_id);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_logs (
  shop_id TEXT NOT NULL,
  business_date TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  collected INTEGER NOT NULL DEFAULT 0,
  cancelled INTEGER NOT NULL DEFAULT 0,
  leftover INTEGER NOT NULL DEFAULT 0,
  ready_count INTEGER NOT NULL DEFAULT 0,
  ratings_count INTEGER NOT NULL DEFAULT 0,
  rating_sum INTEGER NOT NULL DEFAULT 0,
  scans INTEGER NOT NULL DEFAULT 0,
  median_prep_min REAL,
  median_handoff_min REAL,
  on_time_pct INTEGER,
  closed_at TEXT NOT NULL,
  PRIMARY KEY (shop_id, business_date)
);

CREATE TABLE IF NOT EXISTS subscriptions (
  shop_id TEXT PRIMARY KEY,
  plan TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'trial',
  monthly_fee_jod REAL NOT NULL DEFAULT 0,
  started_on TEXT,
  renews_on TEXT,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
