'use strict';

/**
 * Cloudflare D1 data layer for BalaWait / DorakQR.
 * Mirrors the interface of the Firestore db.js so views/server routes stay the same.
 */

const SHOP_THEMES = ['balawait', 'holysmash'];
const normalizeTheme = (theme) => (SHOP_THEMES.includes(theme) ? theme : 'balawait');
const nowIso = () => new Date().toISOString();

/* ---------- Time & encoding helpers ---------- */

function businessDate(now = new Date()) {
  // Jordan is UTC+3 year-round. Business day starts at 04:00 local.
  const localMs = now.getTime() + 3 * 60 * 60 * 1000;
  const cutoff = new Date(localMs - 4 * 60 * 60 * 1000);
  return cutoff.toISOString().slice(0, 10);
}

function bytesToBase64Url(bytes) {
  let binary = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  const padded = String(str).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (String(str).length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function bytesToHex(bytes) {
  return Array.from(new Uint8Array(bytes)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqualStr(a, b) {
  const x = String(a);
  const y = String(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i += 1) {
    diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  }
  return diff === 0;
}

/* ---------- PIN hashing (Web Crypto PBKDF2-SHA256) ---------- */

const PIN_ITERATIONS = 10000;

async function hashPin(pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(pin)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PIN_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2$${bytesToBase64Url(salt)}$${bytesToBase64Url(new Uint8Array(bits))}`;
}

async function verifyPin(pin, stored) {
  if (!stored || !String(stored).startsWith('pbkdf2$')) return false;
  const parts = String(stored).split('$');
  if (parts.length !== 3) return false;
  try {
    const salt = base64UrlToBytes(parts[1]);
    const expected = parts[2];
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(String(pin)),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: PIN_ITERATIONS, hash: 'SHA-256' },
      keyMaterial,
      256
    );
    return timingSafeEqualStr(bytesToBase64Url(new Uint8Array(bits)), expected);
  } catch {
    return false;
  }
}

/* ---------- D1 helpers ---------- */

const first = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).first();
const all = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).all().then((r) => r.results || []);
const run = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).run();
const newToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return bytesToBase64Url(bytes);
};

const isExistsError = (error) =>
  Boolean(error) && (/UNIQUE constraint failed/i.test(String(error.message)) || error.code === 6 || /ALREADY_EXISTS/i.test(String(error.message)));

/* ---------- Shops (short per-isolate cache to cut reads) ---------- */

// Short cache so admin edits (PIN, ETA, Google link, theme) reach other isolates quickly.
const SHOP_CACHE_TTL_MS = 5 * 1000;
const shopCache = new Map();

function cacheShop(shop) {
  if (shop && shop.id) {
    shopCache.set(String(shop.id), { shop: { ...shop }, expiresAt: Date.now() + SHOP_CACHE_TTL_MS });
  }
  return shop;
}

function invalidateShopCache(id) {
  shopCache.delete(String(id));
}

async function getShopById(env, id) {
  if (!id) return null;
  const key = String(id);
  const cached = shopCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return { ...cached.shop };
  const shop = await first(env, 'SELECT * FROM shops WHERE id = ?', key);
  if (shop) cacheShop(shop);
  else shopCache.delete(key);
  return shop || null;
}

const getShopBySlug = (env, slug) => getShopById(env, slug);

async function listShops(env) {
  const rows = await all(env, 'SELECT * FROM shops ORDER BY created_at ASC');
  return rows.map(cacheShop);
}

async function createShop(env, {
  slug,
  nameAr,
  nameEn = null,
  pin,
  eta = 7,
  googleReviewUrl = null,
  theme = 'balawait'
}) {
  const id = String(slug).toLowerCase();
  const pinHash = await hashPin(pin);
  const data = {
    id,
    slug: id,
    name_ar: String(nameAr),
    name_en: nameEn ? String(nameEn) : null,
    pin_hash: pinHash,
    default_eta_min: Math.min(45, Math.max(1, Number(eta) || 7)),
    google_review_url: googleReviewUrl ? String(googleReviewUrl) : null,
    theme: normalizeTheme(theme),
    created_at: nowIso()
  };
  try {
    await env.DB.prepare(
      `INSERT INTO shops (id, slug, name_ar, name_en, pin_hash, default_eta_min, google_review_url, theme, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      data.id, data.slug, data.name_ar, data.name_en, data.pin_hash,
      data.default_eta_min, data.google_review_url, data.theme, data.created_at
    ).run();
  } catch (error) {
    if (isExistsError(error)) {
      const conflict = new Error('UNIQUE slug');
      conflict.code = 'UNIQUE';
      throw conflict;
    }
    throw error;
  }
  invalidateShopCache(id);
  return { ...data };
}

async function updateShop(env, id, { nameAr, nameEn, pin, eta, googleReviewUrl, theme }) {
  const existing = await getShopById(env, id);
  if (!existing) return null;
  const patch = {
    name_ar: nameAr != null ? String(nameAr) : existing.name_ar,
    name_en: nameEn != null ? String(nameEn) || null : existing.name_en,
    pin_hash: pin ? await hashPin(pin) : existing.pin_hash,
    default_eta_min:
      eta != null ? Math.min(45, Math.max(1, Number(eta) || existing.default_eta_min)) : existing.default_eta_min,
    google_review_url:
      googleReviewUrl !== undefined ? (googleReviewUrl ? String(googleReviewUrl) : null) : existing.google_review_url || null,
    theme: theme !== undefined ? normalizeTheme(theme) : existing.theme || 'balawait'
  };
  await env.DB.prepare(
    `UPDATE shops SET name_ar = ?, name_en = ?, pin_hash = ?, default_eta_min = ?, google_review_url = ?, theme = ? WHERE id = ?`
  ).bind(patch.name_ar, patch.name_en, patch.pin_hash, patch.default_eta_min, patch.google_review_url, patch.theme, String(id)).run();
  invalidateShopCache(id);
  return getShopById(env, id);
}

async function deleteShopCascade(env, shopId) {
  const id = String(shopId);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM push_subscriptions WHERE shop_id = ? OR order_id IN (SELECT id FROM orders WHERE shop_id = ?)').bind(id, id),
    env.DB.prepare('DELETE FROM events WHERE shop_id = ?').bind(id),
    env.DB.prepare('DELETE FROM orders WHERE shop_id = ?').bind(id),
    env.DB.prepare('DELETE FROM daily_stats WHERE shop_id = ?').bind(id),
    env.DB.prepare('DELETE FROM daily_logs WHERE shop_id = ?').bind(id),
    env.DB.prepare('DELETE FROM subscriptions WHERE shop_id = ?').bind(id),
    env.DB.prepare('DELETE FROM shops WHERE id = ?').bind(id)
  ]);
  invalidateShopCache(id);
}

/* ---------- Orders ---------- */

const orderDocId = (shopId, date, displayNumber) => `${shopId}__${date}__${displayNumber}`;

async function getOrderById(env, id) {
  if (!id) return null;
  return (await first(env, 'SELECT * FROM orders WHERE id = ?', String(id))) || null;
}

async function getOrderByToken(env, token) {
  if (!token) return null;
  return (await first(env, 'SELECT * FROM orders WHERE token = ? LIMIT 1', String(token))) || null;
}

async function lookupOrder(env, shopId, date, number) {
  return (await first(env, 'SELECT * FROM orders WHERE id = ?', orderDocId(shopId, date, number))) || null;
}

async function createTrackingOrder(env, shop, number, { createdAt = null, eta = null, displayNumber = null, lang = 'ar' } = {}) {
  const created = createdAt ? new Date(createdAt) : new Date();
  const date = businessDate(created);
  const at = created.toISOString();
  const explicitNumber = displayNumber != null ? Number.parseInt(displayNumber, 10) : null;
  const display = Number.isFinite(explicitNumber) && explicitNumber >= 1 && explicitNumber <= 9999
    ? explicitNumber
    : Number.isFinite(Number(number)) && Number(number) >= 1 && Number(number) <= 9999
      ? Number(number)
      : 1;
  const etaMin = Math.min(45, Math.max(1, Number(eta) || Number(shop.default_eta_min) || 7));
  const docId = orderDocId(shop.id, date, display);
  const token = newToken();
  const data = {
    id: docId,
    shop_id: String(shop.id),
    token,
    display_number: display,
    business_date: date,
    status: 'preparing',
    eta_min: etaMin,
    lang: lang === 'en' ? 'en' : 'ar',
    rating: null,
    rated_at: null,
    created_at: at,
    preparing_at: at,
    ready_at: null,
    collected_at: null,
    cancelled_at: null,
    status_changed_at: at,
    last_seen_at: null
  };
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO orders (id, shop_id, token, display_number, business_date, status, eta_min, lang, rating, rated_at, created_at, preparing_at, ready_at, collected_at, cancelled_at, status_changed_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        data.id, data.shop_id, data.token, data.display_number, data.business_date, data.status, data.eta_min, data.lang,
        null, null, data.created_at, data.preparing_at, null, null, null, data.status_changed_at, null
      ),
      env.DB.prepare('INSERT INTO events (shop_id, order_id, type, at, meta) VALUES (?, ?, ?, ?, ?)')
        .bind(data.shop_id, data.id, 'order_created', nowIso(), JSON.stringify({ number: display, eta: etaMin })),
      env.DB.prepare('INSERT INTO events (shop_id, order_id, type, at, meta) VALUES (?, ?, ?, ?, ?)')
        .bind(data.shop_id, data.id, 'tracking_started', nowIso(), JSON.stringify({ number: display })),
      env.DB.prepare(
        `INSERT INTO daily_stats (shop_id, business_date, scans, page_opens, board_version) VALUES (?, ?, 0, 0, 1)
         ON CONFLICT(shop_id, business_date) DO UPDATE SET board_version = board_version + 1`
      ).bind(data.shop_id, date)
    ]);
  } catch (error) {
    if (isExistsError(error)) {
      const conflict = new Error('ALREADY_EXISTS order');
      conflict.code = 6;
      throw conflict;
    }
    throw error;
  }
  return getOrderById(env, docId);
}

async function lookupOrTrackOrder(env, shop, number, date = businessDate(), lang = 'ar') {
  const wantLang = lang === 'en' ? 'en' : 'ar';
  const existing = await lookupOrder(env, shop.id, date, number);
  if (existing) {
    if (existing.lang !== wantLang) {
      try {
        await run(env, 'UPDATE orders SET lang = ? WHERE id = ?', wantLang, existing.id);
        existing.lang = wantLang;
      } catch {}
    }
    return { order: existing, created: false };
  }
  try {
    const order = await createTrackingOrder(env, shop, number, { lang: wantLang });
    return { order, created: true };
  } catch (error) {
    if (isExistsError(error)) {
      return { order: await lookupOrder(env, shop.id, date, number), created: false };
    }
    throw error;
  }
}

async function bumpVersionStmt(env, shopId, date) {
  return env.DB.prepare(
    `INSERT INTO daily_stats (shop_id, business_date, scans, page_opens, board_version) VALUES (?, ?, 0, 0, 1)
     ON CONFLICT(shop_id, business_date) DO UPDATE SET board_version = board_version + 1`
  ).bind(String(shopId), date);
}

async function rateOrder(env, token, rating) {
  const order = await getOrderByToken(env, token);
  if (!order) return { error: 'not_found' };
  const value = Number(rating);
  if (!Number.isInteger(value) || value < 1 || value > 5) return { error: 'invalid_rating' };
  const at = nowIso();
  await env.DB.batch([
    env.DB.prepare('UPDATE orders SET rating = ?, rated_at = ? WHERE id = ?').bind(value, at, order.id),
    env.DB.prepare('INSERT INTO events (shop_id, order_id, type, at, meta) VALUES (?, ?, ?, ?, ?)')
      .bind(order.shop_id, order.id, 'rating_submitted', nowIso(), JSON.stringify({ rating: value })),
    await bumpVersionStmt(env, order.shop_id, order.business_date || businessDate())
  ]);
  return { order: await getOrderById(env, order.id) };
}

const NEXT_STATUS = { preparing: 'ready', ready: 'collected' };
const PREVIOUS_STATUS = { ready: 'preparing', collected: 'ready' };

async function advanceOrder(env, orderId, shopId) {
  const order = await getOrderById(env, orderId);
  if (!order || String(order.shop_id) !== String(shopId)) return null;
  if (!NEXT_STATUS[order.status]) return order;
  const next = NEXT_STATUS[order.status];
  const at = nowIso();
  const patch = { status: next, status_changed_at: at };
  if (next === 'ready') patch.ready_at = at;
  if (next === 'collected') patch.collected_at = at;
  const stmts = [
    env.DB.prepare(
      `UPDATE orders SET status = ?, status_changed_at = ?, ready_at = COALESCE(?, ready_at), collected_at = COALESCE(?, collected_at) WHERE id = ?`
    ).bind(next, at, patch.ready_at || null, patch.collected_at || null, order.id),
    env.DB.prepare('INSERT INTO events (shop_id, order_id, type, at, meta) VALUES (?, ?, ?, ?, ?)')
      .bind(shopId, order.id, 'status_changed', nowIso(), JSON.stringify({ from: order.status, to: next }))
  ];
  if (next === 'collected') {
    stmts.push(env.DB.prepare('INSERT INTO events (shop_id, order_id, type, at, meta) VALUES (?, ?, ?, ?, ?)')
      .bind(shopId, order.id, 'order_collected', nowIso(), '{}'));
  }
  stmts.push(await bumpVersionStmt(env, shopId, order.business_date || businessDate()));
  await env.DB.batch(stmts);
  return getOrderById(env, order.id);
}

async function undoOrder(env, orderId, shopId) {
  const order = await getOrderById(env, orderId);
  if (!order || String(order.shop_id) !== String(shopId)) return { ok: false, reason: 'not_found' };
  const previous = PREVIOUS_STATUS[order.status];
  if (!previous) return { ok: false, reason: 'not_possible' };
  const changed = Date.parse(order.status_changed_at || order.created_at);
  if (!Number.isFinite(changed) || Date.now() - changed > 30000) {
    return { ok: false, reason: 'too_late' };
  }
  const at = nowIso();
  const readyAt = order.status === 'ready' ? null : order.ready_at;
  const collectedAt = order.status === 'collected' ? null : order.collected_at;
  await env.DB.batch([
    env.DB.prepare('UPDATE orders SET status = ?, status_changed_at = ?, ready_at = ?, collected_at = ? WHERE id = ?')
      .bind(previous, at, readyAt, collectedAt, order.id),
    env.DB.prepare('INSERT INTO events (shop_id, order_id, type, at, meta) VALUES (?, ?, ?, ?, ?)')
      .bind(shopId, order.id, 'undo', nowIso(), JSON.stringify({ from: order.status, to: previous })),
    await bumpVersionStmt(env, shopId, order.business_date || businessDate())
  ]);
  return { ok: true, order: await getOrderById(env, order.id) };
}

async function cancelOrder(env, orderId, shopId) {
  const order = await getOrderById(env, orderId);
  if (!order || String(order.shop_id) !== String(shopId)) return null;
  if (!['preparing', 'ready'].includes(order.status)) return order;
  const at = nowIso();
  await env.DB.batch([
    env.DB.prepare('UPDATE orders SET status = ?, cancelled_at = ?, status_changed_at = ? WHERE id = ?')
      .bind('cancelled', at, at, order.id),
    env.DB.prepare('INSERT INTO events (shop_id, order_id, type, at, meta) VALUES (?, ?, ?, ?, ?)')
      .bind(shopId, order.id, 'status_changed', nowIso(), JSON.stringify({ from: order.status, to: 'cancelled' })),
    await bumpVersionStmt(env, shopId, order.business_date || businessDate())
  ]);
  return getOrderById(env, order.id);
}

async function listOrdersForDate(env, shopId, date = businessDate()) {
  return all(
    env,
    'SELECT * FROM orders WHERE shop_id = ? AND business_date = ? ORDER BY CAST(display_number AS INTEGER) ASC',
    String(shopId),
    date
  );
}

/* ---------- Events & daily stats ---------- */

async function addEvent(env, shopId, orderId, type, meta = {}) {
  const stmts = [
    env.DB.prepare('INSERT INTO events (shop_id, order_id, type, at, meta) VALUES (?, ?, ?, ?, ?)')
      .bind(String(shopId), orderId ? String(orderId) : null, String(type), nowIso(), JSON.stringify(meta || {}))
  ];
  const date = businessDate();
  if (type === 'lookup_ok') {
    // Count the scan without bumping board_version: new orders already bump it on insert, and
    // repeat lookups of an existing order don't change the staff board (avoids extra refetches).
    stmts.push(env.DB.prepare(
      `INSERT INTO daily_stats (shop_id, business_date, scans, page_opens, board_version) VALUES (?, ?, 1, 0, 0)
       ON CONFLICT(shop_id, business_date) DO UPDATE SET scans = scans + 1`
    ).bind(String(shopId), date));
  }
  // page_open and other events are stored for diagnostics only — no daily_stats write or version bump.
  await env.DB.batch(stmts);
}

async function bumpBoardVersion(env, shopId, date = businessDate()) {
  await (await bumpVersionStmt(env, shopId, date)).run();
}

async function getDailyCounters(env, shopId, date = businessDate()) {
  const row = await first(env, 'SELECT * FROM daily_stats WHERE shop_id = ? AND business_date = ?', String(shopId), date);
  if (!row) return { scans: 0, pageOpens: 0, board_version: 0 };
  return { scans: row.scans, pageOpens: row.page_opens, board_version: row.board_version };
}

async function touchLastSeen(env, order) {
  if (!order || !order.id) return;
  const last = Date.parse(order.last_seen_at || '');
  if (Number.isFinite(last) && Date.now() - last < 30000) return;
  try {
    const at = nowIso();
    await run(env, 'UPDATE orders SET last_seen_at = ? WHERE id = ?', at, order.id);
    order.last_seen_at = at;
  } catch {}
}

async function countOrderEvents(env, orderId, type) {
  const row = await first(env, 'SELECT COUNT(*) AS n FROM events WHERE order_id = ? AND type = ?', String(orderId), String(type));
  return row ? Number(row.n) : 0;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function statsForShop(env, shopId, date = businessDate(), preloaded = null) {
  const orders = preloaded && preloaded.orders ? preloaded.orders : await listOrdersForDate(env, shopId, date);
  const counters = preloaded && preloaded.counters ? preloaded.counters : await getDailyCounters(env, shopId, date);
  const live = orders.filter((o) => ['preparing', 'ready'].includes(o.status));
  const collected = orders.filter((o) => o.status === 'collected' && o.ready_at && o.collected_at);
  const ready = orders.filter((o) => Boolean(o.ready_at));

  const prepTimes = ready
    .map((o) => (Date.parse(o.ready_at) - Date.parse(o.created_at)) / 60000)
    .filter((n) => Number.isFinite(n) && n >= 0);
  const handoffTimes = collected
    .map((o) => (Date.parse(o.collected_at) - Date.parse(o.ready_at)) / 60000)
    .filter((n) => Number.isFinite(n) && n >= 0);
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
    scans: Number(counters.scans || 0),
    pageOpens: Number(counters.pageOpens || 0)
  };
}

/* ---------- Daily log (one summary row per closed business day) ---------- */

async function dailyLogSummary(env, shopId, date) {
  const orders = await listOrdersForDate(env, shopId, date);
  const counters = await getDailyCounters(env, shopId, date);
  const stats = await statsForShop(env, shopId, date, { orders, counters });
  const ratings = orders
    .map((o) => Number(o.rating))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 5);
  const hasStatus = (status) => orders.filter((o) => o.status === status).length;
  return {
    business_date: date,
    total: stats.total,
    collected: hasStatus('collected'),
    cancelled: hasStatus('cancelled'),
    leftover: orders.filter((o) => ['new', 'preparing', 'ready'].includes(o.status)).length,
    ready_count: orders.filter((o) => Boolean(o.ready_at)).length,
    ratings_count: ratings.length,
    rating_sum: ratings.reduce((a, b) => a + b, 0),
    scans: Number(stats.scans || 0),
    median_prep_min: stats.medianPrep,
    median_handoff_min: stats.medianHandoff,
    on_time_pct: stats.onTimePct
  };
}

async function archiveDailyLog(env, shopId, date) {
  const summary = await dailyLogSummary(env, shopId, date);
  const closedAt = nowIso();
  await run(
    env,
    `INSERT INTO daily_logs (shop_id, business_date, total, collected, cancelled, leftover, ready_count, ratings_count, rating_sum, scans, median_prep_min, median_handoff_min, on_time_pct, closed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(shop_id, business_date) DO UPDATE SET
       total = excluded.total, collected = excluded.collected, cancelled = excluded.cancelled, leftover = excluded.leftover,
       ready_count = excluded.ready_count, ratings_count = excluded.ratings_count, rating_sum = excluded.rating_sum,
       scans = excluded.scans, median_prep_min = excluded.median_prep_min, median_handoff_min = excluded.median_handoff_min,
       on_time_pct = excluded.on_time_pct, closed_at = excluded.closed_at`,
    String(shopId), date,
    summary.total, summary.collected, summary.cancelled, summary.leftover, summary.ready_count,
    summary.ratings_count, summary.rating_sum, summary.scans,
    summary.median_prep_min, summary.median_handoff_min, summary.on_time_pct, closedAt
  );
  return { ...summary, closed_at: closedAt };
}

/**
 * Archive every past business day that has orders but no daily_logs row yet.
 * Called by the daily cron (04:05 Amman) and on demand when the admin opens the daily log.
 */
async function ensureDailyLogs(env, shopId = null) {
  const today = businessDate();
  let shopIds;
  if (shopId) {
    shopIds = [String(shopId)];
  } else {
    const rows = await all(env, 'SELECT id FROM shops ORDER BY created_at ASC');
    shopIds = rows.map((row) => String(row.id));
  }
  let archived = 0;
  for (const id of shopIds) {
    const missing = await all(
      env,
      `SELECT DISTINCT o.business_date AS d FROM orders o
       WHERE o.shop_id = ? AND o.business_date < ?
         AND NOT EXISTS (SELECT 1 FROM daily_logs l WHERE l.shop_id = o.shop_id AND l.business_date = o.business_date)
       ORDER BY o.business_date ASC`,
      id,
      today
    );
    for (const row of missing) {
      await archiveDailyLog(env, id, row.d);
      archived += 1;
    }
  }
  return archived;
}

async function listDailyLogs(env, shopId, limit = 60) {
  const safeLimit = Math.max(1, Math.min(365, Number(limit) || 60));
  return all(
    env,
    'SELECT * FROM daily_logs WHERE shop_id = ? ORDER BY business_date DESC LIMIT ?',
    String(shopId),
    safeLimit
  );
}

/* ---------- Push subscriptions & settings ---------- */

async function subscriptionId(env, orderId, endpoint) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${orderId}|${endpoint}`));
  return bytesToHex(digest);
}

async function savePushSubscription(env, orderId, shopId, subscription) {
  if (!subscription || typeof subscription !== 'object') return null;
  const endpoint = String(subscription.endpoint || '').trim();
  const p256dh = String(subscription.p256dh || '').trim();
  const auth = String(subscription.auth || '').trim();
  if (!endpoint || !p256dh || !auth) return null;
  const id = await subscriptionId(env, orderId, endpoint);
  const data = {
    shop_id: String(shopId),
    order_id: String(orderId),
    endpoint,
    p256dh,
    auth,
    created_at: nowIso()
  };
  await run(
    env,
    `INSERT INTO push_subscriptions (id, shop_id, order_id, endpoint, p256dh, auth, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth, created_at = excluded.created_at`,
    id, data.shop_id, data.order_id, data.endpoint, data.p256dh, data.auth, data.created_at
  );
  return { id, ...data };
}

async function listPushSubscriptions(env, orderId) {
  return all(env, 'SELECT * FROM push_subscriptions WHERE order_id = ?', String(orderId));
}

async function deletePushSubscription(env, id) {
  await run(env, 'DELETE FROM push_subscriptions WHERE id = ?', String(id));
}

async function deletePushSubscriptionsForOrder(env, orderId) {
  await run(env, 'DELETE FROM push_subscriptions WHERE order_id = ?', String(orderId));
}

async function getSetting(env, key) {
  const row = await first(env, 'SELECT value FROM settings WHERE key = ?', String(key));
  return row ? row.value : null;
}

async function setSetting(env, key, value) {
  await run(
    env,
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    String(key),
    String(value)
  );
}

/* ---------- Admin password (D1 hash, falls back to ADMIN_PASSWORD env secret) ---------- */

async function verifyAdminPassword(env, password) {
  const stored = await getSetting(env, 'admin_password');
  if (stored && String(stored).startsWith('pbkdf2$')) {
    return verifyPin(password, stored);
  }
  const fallback = String(env.ADMIN_PASSWORD || '');
  if (!fallback) return false;
  return timingSafeEqualStr(String(password == null ? '' : password), fallback);
}

async function setAdminPassword(env, password) {
  const hash = await hashPin(password);
  await setSetting(env, 'admin_password', hash);
  return true;
}

/* ---------- Restaurant subscriptions (admin subscription manager) ---------- */

const SUBSCRIPTION_STATUSES = ['trial', 'active', 'paused', 'cancelled'];

async function getSubscription(env, shopId) {
  return (await first(env, 'SELECT * FROM subscriptions WHERE shop_id = ?', String(shopId))) || null;
}

async function listSubscriptions(env) {
  return all(env, 'SELECT * FROM subscriptions');
}

async function setSubscription(env, shopId, { plan = '', status = 'trial', fee = 0, startedOn = null, renewsOn = null, notes = '' } = {}) {
  const safeStatus = SUBSCRIPTION_STATUSES.includes(status) ? status : 'trial';
  const safeFee = Math.max(0, Math.min(100000, Number(fee) || 0));
  const now = nowIso();
  await run(
    env,
    `INSERT INTO subscriptions (shop_id, plan, status, monthly_fee_jod, started_on, renews_on, notes, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(shop_id) DO UPDATE SET
       plan = excluded.plan, status = excluded.status, monthly_fee_jod = excluded.monthly_fee_jod,
       started_on = excluded.started_on, renews_on = excluded.renews_on, notes = excluded.notes, updated_at = excluded.updated_at`,
    String(shopId), String(plan || '').slice(0, 60), safeStatus, safeFee,
    startedOn || null, renewsOn || null, String(notes || '').slice(0, 300), now
  );
  return getSubscription(env, shopId);
}

/* ---------- Seed ---------- */

const HOLY_SMASH_MAPS_URL = 'https://www.google.com/maps/place/Holy+smash+burger/@31.9738477,35.8410213,17z/data=!3m1!4b1!4m6!3m5!1s0x151ca1e85b23bd41:0x6dbff9829ad3edf9!8m2!3d31.9738477!4d35.8410213!16s%2Fg%2F11z9b0px7h?entry=ttu&g_ep=EgoyMDI2MTIxNi4wIKXMDSoASAFQAw%3D%3D';
const OLD_HOLY_SMASH_SEARCH_URL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Holy Smash Burger Mecca St Amman')}`;
const OLD_HOLY_SMASH_PLACE_ID_URL = 'https://www.google.com/maps/place/?q=place_id:ChIJQb0jW-ihHBUR-e3TmoL5v20';

async function ensurePilotShop(env) {
  invalidateShopCache('holy-smash');
  let pilot = await getShopBySlug(env, 'holy-smash');
  if (!pilot) {
    try {
      pilot = await createShop(env, {
        slug: 'holy-smash',
        nameAr: 'هولي سماش برجر',
        nameEn: 'Holy Smash Burger',
        pin: '1234',
        eta: 8,
        googleReviewUrl: HOLY_SMASH_MAPS_URL,
        theme: 'holysmash'
      });
    } catch (error) {
      if (error && error.code === 'UNIQUE') pilot = await getShopBySlug(env, 'holy-smash');
      else throw error;
    }
    return pilot;
  }
  const updates = {};
  if (pilot.theme !== 'holysmash') updates.theme = 'holysmash';
  if ([OLD_HOLY_SMASH_SEARCH_URL, OLD_HOLY_SMASH_PLACE_ID_URL].includes(String(pilot.google_review_url || ''))) {
    updates.googleReviewUrl = HOLY_SMASH_MAPS_URL;
  }
  if (Object.keys(updates).length) {
    await updateShop(env, pilot.id, updates);
    pilot = await getShopBySlug(env, 'holy-smash');
  }
  return pilot;
}

async function seedDemo(env) {
  let demo = await getShopBySlug(env, 'rabieh');
  if (!demo) {
    demo = await createShop(env, {
      slug: 'rabieh',
      nameAr: 'كافيه الرابية',
      nameEn: 'Al Rabieh Café',
      pin: '1234',
      eta: 7,
      googleReviewUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('كافيه الرابية عمّان')}`
    });
  }
  await ensurePilotShop(env);
  return demo;
}

export {
  SHOP_THEMES,
  businessDate,
  nowIso,
  bytesToBase64Url,
  base64UrlToBytes,
  hashPin,
  verifyPin,
  getShopById,
  getShopBySlug,
  listShops,
  createShop,
  updateShop,
  deleteShopCascade,
  getOrderById,
  getOrderByToken,
  lookupOrder,
  lookupOrTrackOrder,
  createTrackingOrder,
  rateOrder,
  advanceOrder,
  undoOrder,
  cancelOrder,
  listOrdersForDate,
  addEvent,
  bumpBoardVersion,
  getDailyCounters,
  touchLastSeen,
  countOrderEvents,
  statsForShop,
  dailyLogSummary,
  archiveDailyLog,
  ensureDailyLogs,
  listDailyLogs,
  savePushSubscription,
  listPushSubscriptions,
  deletePushSubscription,
  deletePushSubscriptionsForOrder,
  getSetting,
  setSetting,
  verifyAdminPassword,
  setAdminPassword,
  SUBSCRIPTION_STATUSES,
  getSubscription,
  listSubscriptions,
  setSubscription,
  ensurePilotShop,
  seedDemo
};
