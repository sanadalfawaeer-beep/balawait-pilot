'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'balawait.db');
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS shops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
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
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,
    display_number INTEGER NOT NULL,
    business_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'preparing',
    eta_min INTEGER NOT NULL DEFAULT 7,
    rating INTEGER,
    rated_at TEXT,
    created_at TEXT NOT NULL,
    preparing_at TEXT,
    ready_at TEXT,
    collected_at TEXT,
    cancelled_at TEXT,
    status_changed_at TEXT NOT NULL,
    last_seen_at TEXT
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_shop_day_number
    ON orders(shop_id, business_date, display_number);

  CREATE INDEX IF NOT EXISTS idx_orders_shop_day_status
    ON orders(shop_id, business_date, status);

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    type TEXT NOT NULL,
    at TEXT NOT NULL,
    meta TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_events_shop_at ON events(shop_id, at);

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_push_order_endpoint
    ON push_subscriptions(order_id, endpoint);

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

const nowIso = () => new Date().toISOString();

// Add the theme column to databases created before per-shop branding.
if (!db.prepare('PRAGMA table_info(shops)').all().some((c) => c.name === 'theme')) {
  db.exec("ALTER TABLE shops ADD COLUMN theme TEXT NOT NULL DEFAULT 'balawait'");
}

const SHOP_THEMES = ['balawait', 'holysmash'];
const normalizeTheme = (theme) => (SHOP_THEMES.includes(theme) ? theme : 'balawait');

function businessDate(now = new Date()) {
  // Jordan is UTC+3 year-round. Business day starts at 04:00 local.
  const localMs = now.getTime() + 3 * 60 * 60 * 1000;
  const cutoff = new Date(localMs - 4 * 60 * 60 * 1000);
  return cutoff.toISOString().slice(0, 10);
}

function businessDayStart(dateStr) {
  // 04:00 Asia/Amman == 01:00 UTC
  return new Date(`${dateStr}T01:00:00.000Z`).toISOString();
}

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPin(pin, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  try {
    const candidate = crypto.scryptSync(String(pin), salt, 32);
    const expected = Buffer.from(hash, 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

const newToken = () => crypto.randomBytes(9).toString('base64url');

/* ---------- Shops ---------- */

const getShopBySlug = (slug) =>
  db.prepare('SELECT * FROM shops WHERE slug = ?').get(String(slug));

const getShopById = (id) =>
  db.prepare('SELECT * FROM shops WHERE id = ?').get(Number(id));

const listShops = () =>
  db.prepare('SELECT * FROM shops ORDER BY id ASC').all();

function createShop({
  slug,
  nameAr,
  nameEn = null,
  pin,
  eta = 7,
  googleReviewUrl = null,
  theme = 'balawait'
}) {
  const result = db
    .prepare(
      `INSERT INTO shops (slug, name_ar, name_en, pin_hash, default_eta_min, google_review_url, theme, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(slug).toLowerCase(),
      String(nameAr),
      nameEn ? String(nameEn) : null,
      hashPin(pin),
      Math.min(45, Math.max(1, Number(eta) || 7)),
      googleReviewUrl ? String(googleReviewUrl) : null,
      normalizeTheme(theme),
      nowIso()
    );
  return getShopById(Number(result.lastInsertRowid));
}

function updateShop(id, { nameAr, nameEn, pin, eta, googleReviewUrl, theme }) {
  const existing = getShopById(id);
  if (!existing) return null;
  const nextPinHash = pin ? hashPin(pin) : existing.pin_hash;
  const nextReviewUrl =
    googleReviewUrl !== undefined ? (googleReviewUrl ? String(googleReviewUrl) : null) : existing.google_review_url;
  const nextTheme = theme !== undefined ? normalizeTheme(theme) : existing.theme || 'balawait';
  db.prepare(
    `UPDATE shops
     SET name_ar = ?, name_en = ?, pin_hash = ?, default_eta_min = ?, google_review_url = ?, theme = ?
     WHERE id = ?`
  ).run(
    nameAr != null ? String(nameAr) : existing.name_ar,
    nameEn != null ? String(nameEn) || null : existing.name_en,
    nextPinHash,
    eta != null ? Math.min(45, Math.max(1, Number(eta) || existing.default_eta_min)) : existing.default_eta_min,
    nextReviewUrl,
    nextTheme,
    Number(id)
  );
  return getShopById(id);
}

/* ---------- Orders ---------- */

const getOrderById = (id) =>
  db
    .prepare(
      `SELECT o.*, s.slug AS shop_slug, s.name_ar AS shop_name_ar, s.name_en AS shop_name_en,
              s.google_review_url AS shop_review_url
       FROM orders o JOIN shops s ON s.id = o.shop_id
       WHERE o.id = ?`
    )
    .get(Number(id));

const getOrderByToken = (token) =>
  db
    .prepare(
      `SELECT o.*, s.slug AS shop_slug, s.name_ar AS shop_name_ar, s.name_en AS shop_name_en,
              s.google_review_url AS shop_review_url
       FROM orders o JOIN shops s ON s.id = o.shop_id
       WHERE o.token = ?`
    )
    .get(String(token));

const lookupOrder = (shopId, date, number) =>
  db
    .prepare(
      `SELECT * FROM orders
       WHERE shop_id = ? AND business_date = ? AND display_number = ?
       ORDER BY id DESC LIMIT 1`
    )
    .get(Number(shopId), date, Number(number));

function nextDisplayNumber(shopId, date) {
  const row = db
    .prepare(
      `SELECT COALESCE(MAX(display_number), 0) AS n
       FROM orders WHERE shop_id = ? AND business_date = ?`
    )
    .get(Number(shopId), date);
  return Number(row.n) + 1;
}

function createTrackingOrder(shop, number, { createdAt = null, eta = null, displayNumber = null } = {}) {
  const created = createdAt ? new Date(createdAt) : new Date();
  const date = businessDate(created);
  const at = created.toISOString();
  const token = newToken();
  const explicitNumber = displayNumber != null ? Number.parseInt(displayNumber, 10) : null;
  const display = Number.isFinite(explicitNumber) && explicitNumber >= 1 && explicitNumber <= 9999
    ? explicitNumber
    : Number.isFinite(Number(number)) && Number(number) >= 1 && Number(number) <= 9999
      ? Number(number)
      : nextDisplayNumber(shop.id, date);
  const etaMin = Math.min(45, Math.max(1, Number(eta) || Number(shop.default_eta_min) || 7));

  const result = db
    .prepare(
      `INSERT INTO orders
        (shop_id, token, display_number, business_date, status, eta_min, created_at, preparing_at, status_changed_at)
       VALUES (?, ?, ?, ?, 'preparing', ?, ?, ?, ?)`
    )
    .run(Number(shop.id), token, display, date, etaMin, at, at, at);
  const orderId = Number(result.lastInsertRowid);
  addEvent(shop.id, orderId, 'order_created', { number: display, eta: etaMin });
  addEvent(shop.id, orderId, 'tracking_started', { number: display });
  return getOrderById(orderId);
}

function lookupOrTrackOrder(shop, number, date = businessDate()) {
  const existing = lookupOrder(shop.id, date, number);
  if (existing) return { order: existing, created: false };

  try {
    const order = createTrackingOrder(shop, number);
    return { order, created: true };
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) {
      return { order: lookupOrder(shop.id, date, number), created: false };
    }
    throw error;
  }
}

function rateOrder(token, rating) {
  const order = getOrderByToken(token);
  if (!order) return { error: 'not_found' };
  const value = Number(rating);
  if (!Number.isInteger(value) || value < 1 || value > 5) return { error: 'invalid_rating' };
  db.prepare('UPDATE orders SET rating = ?, rated_at = ? WHERE id = ?').run(value, nowIso(), order.id);
  addEvent(order.shop_id, order.id, 'rating_submitted', { rating: value });
  return { order: getOrderById(order.id) };
}

const NEXT_STATUS = {
  preparing: 'ready',
  ready: 'collected'
};

const PREVIOUS_STATUS = {
  ready: 'preparing',
  collected: 'ready'
};

function advanceOrder(orderId, shopId) {
  const order = getOrderById(orderId);
  if (!order || Number(order.shop_id) !== Number(shopId)) return null;
  if (!NEXT_STATUS[order.status]) return order;

  const next = NEXT_STATUS[order.status];
  const at = nowIso();
  const timestampColumn = next === 'ready' ? 'ready_at' : 'collected_at';

  db.prepare(
    `UPDATE orders SET status = ?, status_changed_at = ?, ${timestampColumn} = ? WHERE id = ?`
  ).run(next, at, at, Number(orderId));

  addEvent(shopId, orderId, 'status_changed', { from: order.status, to: next });
  if (next === 'collected') addEvent(shopId, orderId, 'order_collected', {});
  return getOrderById(orderId);
}

function undoOrder(orderId, shopId) {
  const order = getOrderById(orderId);
  if (!order || Number(order.shop_id) !== Number(shopId)) return { ok: false, reason: 'not_found' };
  const previous = PREVIOUS_STATUS[order.status];
  if (!previous) return { ok: false, reason: 'not_possible' };

  const changed = Date.parse(order.status_changed_at || order.created_at);
  if (!Number.isFinite(changed) || Date.now() - changed > 30000) {
    return { ok: false, reason: 'too_late' };
  }

  const timestampColumn = order.status === 'ready' ? 'ready_at = NULL' : 'collected_at = NULL';
  db.prepare(
    `UPDATE orders SET status = ?, status_changed_at = ?, ${timestampColumn} WHERE id = ?`
  ).run(previous, nowIso(), Number(orderId));

  addEvent(shopId, orderId, 'undo', { from: order.status, to: previous });
  return { ok: true, order: getOrderById(orderId) };
}

function cancelOrder(orderId, shopId) {
  const order = getOrderById(orderId);
  if (!order || Number(order.shop_id) !== Number(shopId)) return null;
  if (!['preparing', 'ready'].includes(order.status)) return order;
  const at = nowIso();
  db.prepare(
    `UPDATE orders SET status = 'cancelled', cancelled_at = ?, status_changed_at = ? WHERE id = ?`
  ).run(at, at, Number(orderId));
  addEvent(shopId, orderId, 'status_changed', { from: order.status, to: 'cancelled' });
  return getOrderById(orderId);
}

function listOrdersForDate(shopId, date = businessDate()) {
  return db
    .prepare(
      `SELECT * FROM orders WHERE shop_id = ? AND business_date = ?
       ORDER BY display_number ASC`
    )
    .all(Number(shopId), date);
}

/* ---------- Events & stats ---------- */

function addEvent(shopId, orderId, type, meta = {}) {
  db.prepare(
    `INSERT INTO events (shop_id, order_id, type, at, meta) VALUES (?, ?, ?, ?, ?)`
  ).run(
    Number(shopId),
    orderId ? Number(orderId) : null,
    String(type),
    nowIso(),
    JSON.stringify(meta || {})
  );
}

function markLastSeen(token) {
  db.prepare('UPDATE orders SET last_seen_at = ? WHERE token = ?').run(nowIso(), String(token));
}

function countEvents(shopId, type, date) {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM events
       WHERE shop_id = ? AND type = ? AND at >= ?`
    )
    .get(Number(shopId), String(type), businessDayStart(date));
  return Number(row.n);
}

function statsForShop(shopId, date = businessDate()) {
  const orders = listOrdersForDate(shopId, date);
  const live = orders.filter((o) => ['preparing', 'ready'].includes(o.status));
  const collected = orders.filter((o) => o.status === 'collected' && o.ready_at && o.collected_at);
  const ready = orders.filter((o) => o.ready_at);

  const prepTimes = ready
    .map((o) => (Date.parse(o.ready_at) - Date.parse(o.created_at)) / 60000)
    .filter((n) => Number.isFinite(n) && n >= 0)
    .sort((a, b) => a - b);

  const handoffTimes = collected
    .map((o) => (Date.parse(o.collected_at) - Date.parse(o.ready_at)) / 60000)
    .filter((n) => Number.isFinite(n) && n >= 0)
    .sort((a, b) => a - b);

  const median = (arr) => {
    if (!arr.length) return null;
    const mid = Math.floor(arr.length / 2);
    return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
  };

  const onTime = ready.filter(
    (o) => Date.parse(o.ready_at) <= Date.parse(o.created_at) + Number(o.eta_min) * 60000
  ).length;

  return {
    date,
    total: orders.length,
    active: live.length,
    preparingNow: orders.filter((o) => o.status === 'preparing').length,
    readyNow: orders.filter((o) => o.status === 'ready').length,
    collected: collected.length,
    cancelled: orders.filter((o) => o.status === 'cancelled').length,
    medianPrep: median(prepTimes),
    medianHandoff: median(handoffTimes),
    onTimePct: ready.length ? Math.round((onTime / ready.length) * 100) : null,
    scans: countEvents(shopId, 'lookup_ok', date),
    pageOpens: countEvents(shopId, 'page_open', date)
  };
}

/* ---------- Push subscriptions & settings ---------- */

function savePushSubscription(orderId, shopId, subscription) {
  if (!subscription || typeof subscription !== 'object') return null;
  const endpoint = String(subscription.endpoint || '').trim();
  const p256dh = String(subscription.p256dh || '').trim();
  const auth = String(subscription.auth || '').trim();
  if (!endpoint || !p256dh || !auth) return null;
  db.prepare(
    `INSERT INTO push_subscriptions (shop_id, order_id, endpoint, p256dh, auth, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(order_id, endpoint) DO UPDATE SET
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       created_at = excluded.created_at`
  ).run(Number(shopId), Number(orderId), endpoint, p256dh, auth, nowIso());
  return db
    .prepare('SELECT * FROM push_subscriptions WHERE order_id = ? AND endpoint = ?')
    .get(Number(orderId), endpoint);
}

const listPushSubscriptions = (orderId) =>
  db.prepare('SELECT * FROM push_subscriptions WHERE order_id = ?').all(Number(orderId));

const deletePushSubscriptionByEndpoint = (endpoint) =>
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(String(endpoint));

const deletePushSubscriptionsForOrder = (orderId) =>
  db.prepare('DELETE FROM push_subscriptions WHERE order_id = ?').run(Number(orderId));

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(String(key));
  return row ? row.value : null;
}

function setSetting(key, value) {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(String(key), String(value));
}

/* ---------- Seed ---------- */

const DEMO_REVIEW_URL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('كافيه الرابية عمّان')}`;
const HOLY_SMASH_REVIEW_PLACEHOLDER = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Holy Smash Burger Mecca St Amman')}`;

function ensurePilotShop() {
  let pilot = getShopBySlug('holy-smash');
  if (!pilot) {
    pilot = createShop({
      slug: 'holy-smash',
      nameAr: 'هولي سماش برجر',
      nameEn: 'Holy Smash Burger',
      pin: '1234',
      eta: 8,
      googleReviewUrl: HOLY_SMASH_REVIEW_PLACEHOLDER,
      theme: 'holysmash'
    });
    console.log('Created pilot shop holy-smash (PIN 1234, ETA 8 min) — replace PIN and Google review link from /admin');
  } else if (pilot.theme !== 'holysmash') {
    updateShop(pilot.id, { theme: 'holysmash' });
  }
  return pilot;
}

function seedDemo() {
  let demo = getShopBySlug('rabieh');
  if (!demo) {
    demo = createShop({
      slug: 'rabieh',
      nameAr: 'كافيه الرابية',
      nameEn: 'Al Rabieh Café',
      pin: '1234',
      eta: 7,
      googleReviewUrl: DEMO_REVIEW_URL
    });
    console.log('Created demo shop rabieh (PIN 1234)');
  }

  ensurePilotShop();

  if (listOrdersForDate(demo.id).length === 0) {
    const now = Date.now();
    const plus = (seconds) => new Date(now + seconds * 1000).toISOString();

    createTrackingOrder(demo, 1, { displayNumber: 1, eta: 5, createdAt: plus(-3 * 60) });

    const second = createTrackingOrder(demo, 2, { displayNumber: 2, eta: 10, createdAt: plus(-8 * 60) });
    advanceOrder(second.id, demo.id);

    const third = createTrackingOrder(demo, 3, { displayNumber: 3, eta: 15, createdAt: plus(-14 * 60) });
    advanceOrder(third.id, demo.id);
    advanceOrder(third.id, demo.id);

    console.log('Seeded 3 demo orders (#1 preparing, #2 ready, #3 collected)');
  } else {
    console.log('Demo shop already has orders today; not seeding more.');
  }
  return demo;
}

module.exports = {
  db,
  DB_PATH,
  businessDate,
  businessDayStart,
  nowIso,
  hashPin,
  verifyPin,
  getShopBySlug,
  getShopById,
  listShops,
  createShop,
  updateShop,
  getOrderById,
  getOrderByToken,
  lookupOrder,
  lookupOrTrackOrder,
  nextDisplayNumber,
  createTrackingOrder,
  rateOrder,
  advanceOrder,
  undoOrder,
  cancelOrder,
  listOrdersForDate,
  addEvent,
  markLastSeen,
  statsForShop,
  savePushSubscription,
  listPushSubscriptions,
  deletePushSubscriptionByEndpoint,
  deletePushSubscriptionsForOrder,
  getSetting,
  setSetting,
  ensurePilotShop,
  seedDemo
};
