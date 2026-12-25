'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Firestore, FieldValue } = require('@google-cloud/firestore');

/* ---------- Firestore initialization ---------- */

function loadFirebaseConfig() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    try {
      return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    } catch (error) {
      throw new Error(`FIREBASE_SERVICE_ACCOUNT is not valid JSON: ${error.message}`);
    }
  }
  // Only use credentials explicitly pointed to by env (never a hard-coded local secret path,
  // so Netlify's function bundler cannot accidentally trace and upload the key file).
  const localKey = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (localKey && fs.existsSync(localKey)) {
    return JSON.parse(fs.readFileSync(localKey, 'utf8'));
  }
  throw new Error(
    'Firebase credentials not configured. Set FIREBASE_SERVICE_ACCOUNT (JSON) or GOOGLE_APPLICATION_CREDENTIALS (path to the service-account JSON).'
  );
}

const serviceAccount = loadFirebaseConfig();
const firestore = new Firestore({
  projectId: process.env.FIREBASE_PROJECT_ID || serviceAccount.project_id,
  credentials: {
    client_email: serviceAccount.client_email,
    private_key: serviceAccount.private_key
  }
});
firestore.settings({ ignoreUndefinedProperties: true });

const SHOPS = firestore.collection('shops');
const ORDERS = firestore.collection('orders');
const EVENTS = firestore.collection('events');
const PUSH = firestore.collection('push_subscriptions');
const SETTINGS = firestore.collection('settings');
const DAILY = firestore.collection('daily_stats');

const SHOP_THEMES = ['balawait', 'holysmash'];
const normalizeTheme = (theme) => (SHOP_THEMES.includes(theme) ? theme : 'balawait');
const nowIso = () => new Date().toISOString();
const isExistsError = (error) =>
  Boolean(error) && (error.code === 6 || error.code === 409 || /ALREADY_EXISTS|already exists/i.test(String(error.message)));

function businessDate(now = new Date()) {
  // Jordan is UTC+3 year-round. Business day starts at 04:00 local.
  const localMs = now.getTime() + 3 * 60 * 60 * 1000;
  const cutoff = new Date(localMs - 4 * 60 * 60 * 1000);
  return cutoff.toISOString().slice(0, 10);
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

function withId(snapshot) {
  if (!snapshot.exists) return null;
  return { id: snapshot.id, ...snapshot.data() };
}

/* ---------- Shops ---------- */

// Short-lived per-instance cache drastically cuts Firestore reads from polling.
const SHOP_CACHE_TTL_MS = process.env.SHOP_CACHE_TTL_MS !== undefined
  ? Math.max(0, Number(process.env.SHOP_CACHE_TTL_MS) || 0)
  : 30 * 1000;
const shopCache = new Map();

function cacheShop(shop) {
  if (SHOP_CACHE_TTL_MS > 0 && shop && shop.id) {
    shopCache.set(String(shop.id), { shop: { ...shop }, expiresAt: Date.now() + SHOP_CACHE_TTL_MS });
  }
  return shop;
}

function invalidateShopCache(id) {
  shopCache.delete(String(id));
}

async function getShopById(id) {
  if (!id) return null;
  const key = String(id);
  if (SHOP_CACHE_TTL_MS > 0) {
    const cached = shopCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return { ...cached.shop };
  }
  const snap = await SHOPS.doc(key).get();
  const shop = withId(snap);
  if (shop) cacheShop(shop);
  else shopCache.delete(key);
  return shop;
}

const getShopBySlug = (slug) => getShopById(slug);

async function listShops() {
  const snap = await SHOPS.get();
  return snap.docs
    .map(withId)
    .map(cacheShop)
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
}

async function createShop({
  slug,
  nameAr,
  nameEn = null,
  pin,
  eta = 7,
  googleReviewUrl = null,
  theme = 'balawait'
}) {
  const id = String(slug).toLowerCase();
  const data = {
    slug: id,
    name_ar: String(nameAr),
    name_en: nameEn ? String(nameEn) : null,
    pin_hash: hashPin(pin),
    default_eta_min: Math.min(45, Math.max(1, Number(eta) || 7)),
    google_review_url: googleReviewUrl ? String(googleReviewUrl) : null,
    theme: normalizeTheme(theme),
    created_at: nowIso()
  };
  try {
    await SHOPS.doc(id).create(data);
  } catch (error) {
    if (isExistsError(error)) {
      const conflict = new Error('UNIQUE slug');
      conflict.code = 'UNIQUE';
      throw conflict;
    }
    throw error;
  }
  return getShopById(id);
}

async function updateShop(id, { nameAr, nameEn, pin, eta, googleReviewUrl, theme }) {
  const existing = await getShopById(id);
  if (!existing) return null;
  const patch = {
    name_ar: nameAr != null ? String(nameAr) : existing.name_ar,
    name_en: nameEn != null ? String(nameEn) || null : existing.name_en,
    pin_hash: pin ? hashPin(pin) : existing.pin_hash,
    default_eta_min:
      eta != null ? Math.min(45, Math.max(1, Number(eta) || existing.default_eta_min)) : existing.default_eta_min,
    google_review_url:
      googleReviewUrl !== undefined ? (googleReviewUrl ? String(googleReviewUrl) : null) : existing.google_review_url || null,
    theme: theme !== undefined ? normalizeTheme(theme) : existing.theme || 'balawait'
  };
  await SHOPS.doc(String(id)).update(patch);
  invalidateShopCache(id);
  return getShopById(id);
}

/* ---------- Orders ---------- */

const orderDocId = (shopId, date, displayNumber) => `${shopId}__${date}__${displayNumber}`;

async function getOrderById(id) {
  if (!id) return null;
  const snap = await ORDERS.doc(String(id)).get();
  return withId(snap);
}

async function getOrderByToken(token) {
  if (!token) return null;
  const snap = await ORDERS.where('token', '==', String(token)).limit(1).get();
  if (snap.empty) return null;
  return withId(snap.docs[0]);
}

async function lookupOrder(shopId, date, number) {
  const snap = await ORDERS.doc(orderDocId(shopId, date, number)).get();
  return withId(snap);
}

async function createTrackingOrder(shop, number, { createdAt = null, eta = null, displayNumber = null, lang = 'ar' } = {}) {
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
  const data = {
    shop_id: String(shop.id),
    token: newToken(),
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
    await ORDERS.doc(docId).create(data);
  } catch (error) {
    if (isExistsError(error)) {
      const conflict = new Error('ALREADY_EXISTS order');
      conflict.code = 6;
      throw conflict;
    }
    throw error;
  }
  await addEvent(shop.id, docId, 'order_created', { number: display, eta: etaMin });
  await addEvent(shop.id, docId, 'tracking_started', { number: display });
  await bumpBoardVersion(shop.id, date);
  return getOrderById(docId);
}

async function lookupOrTrackOrder(shop, number, date = businessDate(), lang = 'ar') {
  const wantLang = lang === 'en' ? 'en' : 'ar';
  const existing = await lookupOrder(shop.id, date, number);
  if (existing) {
    if (existing.lang !== wantLang) {
      try {
        await ORDERS.doc(existing.id).update({ lang: wantLang });
        existing.lang = wantLang;
      } catch {}
    }
    return { order: existing, created: false };
  }
  try {
    const order = await createTrackingOrder(shop, number, { lang: wantLang });
    return { order, created: true };
  } catch (error) {
    if (isExistsError(error)) {
      return { order: await lookupOrder(shop.id, date, number), created: false };
    }
    throw error;
  }
}

async function rateOrder(token, rating) {
  const order = await getOrderByToken(token);
  if (!order) return { error: 'not_found' };
  const value = Number(rating);
  if (!Number.isInteger(value) || value < 1 || value > 5) return { error: 'invalid_rating' };
  await ORDERS.doc(order.id).update({ rating: value, rated_at: nowIso() });
  await addEvent(order.shop_id, order.id, 'rating_submitted', { rating: value });
  await bumpBoardVersion(order.shop_id, order.business_date || businessDate());
  return { order: await getOrderById(order.id) };
}

const NEXT_STATUS = { preparing: 'ready', ready: 'collected' };
const PREVIOUS_STATUS = { ready: 'preparing', collected: 'ready' };

async function advanceOrder(orderId, shopId) {
  const order = await getOrderById(orderId);
  if (!order || String(order.shop_id) !== String(shopId)) return null;
  if (!NEXT_STATUS[order.status]) return order;
  const next = NEXT_STATUS[order.status];
  const at = nowIso();
  const patch = { status: next, status_changed_at: at };
  if (next === 'ready') patch.ready_at = at;
  if (next === 'collected') patch.collected_at = at;
  await ORDERS.doc(order.id).update(patch);
  await addEvent(shopId, order.id, 'status_changed', { from: order.status, to: next });
  if (next === 'collected') await addEvent(shopId, order.id, 'order_collected', {});
  await bumpBoardVersion(shopId, order.business_date || businessDate());
  return getOrderById(order.id);
}

async function undoOrder(orderId, shopId) {
  const order = await getOrderById(orderId);
  if (!order || String(order.shop_id) !== String(shopId)) return { ok: false, reason: 'not_found' };
  const previous = PREVIOUS_STATUS[order.status];
  if (!previous) return { ok: false, reason: 'not_possible' };
  const changed = Date.parse(order.status_changed_at || order.created_at);
  if (!Number.isFinite(changed) || Date.now() - changed > 30000) {
    return { ok: false, reason: 'too_late' };
  }
  const patch = { status: previous, status_changed_at: nowIso() };
  if (order.status === 'ready') patch.ready_at = null;
  if (order.status === 'collected') patch.collected_at = null;
  await ORDERS.doc(order.id).update(patch);
  await addEvent(shopId, order.id, 'undo', { from: order.status, to: previous });
  await bumpBoardVersion(shopId, order.business_date || businessDate());
  return { ok: true, order: await getOrderById(order.id) };
}

async function cancelOrder(orderId, shopId) {
  const order = await getOrderById(orderId);
  if (!order || String(order.shop_id) !== String(shopId)) return null;
  if (!['preparing', 'ready'].includes(order.status)) return order;
  const at = nowIso();
  await ORDERS.doc(order.id).update({ status: 'cancelled', cancelled_at: at, status_changed_at: at });
  await addEvent(shopId, order.id, 'status_changed', { from: order.status, to: 'cancelled' });
  await bumpBoardVersion(shopId, order.business_date || businessDate());
  return getOrderById(order.id);
}

async function listOrdersForDate(shopId, date = businessDate()) {
  const snap = await ORDERS.where('shop_id', '==', String(shopId))
    .where('business_date', '==', date)
    .get();
  return snap.docs
    .map(withId)
    .sort((a, b) => Number(a.display_number) - Number(b.display_number));
}

/* ---------- Events & daily stats ---------- */

async function bumpBoardVersion(shopId, date = businessDate()) {
  await DAILY.doc(`${shopId}__${date}`).set(
    { shop_id: String(shopId), business_date: date, board_version: FieldValue.increment(1) },
    { merge: true }
  );
}

async function getDailyCounters(shopId, date = businessDate()) {
  const snap = await DAILY.doc(`${shopId}__${date}`).get();
  return snap.exists ? snap.data() : {};
}

async function addEvent(shopId, orderId, type, meta = {}) {
  const batch = firestore.batch();
  const eventRef = EVENTS.doc();
  batch.set(eventRef, {
    shop_id: String(shopId),
    order_id: orderId ? String(orderId) : null,
    type: String(type),
    at: nowIso(),
    meta: meta || {}
  });
  const date = businessDate();
  const counterField = type === 'lookup_ok' ? 'scans' : type === 'page_open' ? 'pageOpens' : null;
  if (counterField) {
    batch.set(
      DAILY.doc(`${shopId}__${date}`),
      {
        shop_id: String(shopId),
        business_date: date,
        [counterField]: FieldValue.increment(1),
        board_version: FieldValue.increment(1)
      },
      { merge: true }
    );
  }
  await batch.commit();
}

async function touchLastSeen(order) {
  if (!order || !order.id) return;
  const last = Date.parse(order.last_seen_at || '');
  if (Number.isFinite(last) && Date.now() - last < 30000) return;
  try {
    await ORDERS.doc(order.id).update({ last_seen_at: nowIso() });
  } catch {}
}

async function markLastSeen(token) {
  const order = await getOrderByToken(token);
  if (!order) return;
  await touchLastSeen(order);
}

async function countOrderEvents(orderId, type) {
  const snap = await EVENTS.where('order_id', '==', String(orderId)).get();
  return snap.docs.filter((doc) => doc.data().type === type).length;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function statsForShop(shopId, date = businessDate(), preloaded = null) {
  const orders = preloaded && preloaded.orders ? preloaded.orders : await listOrdersForDate(shopId, date);
  let counters = preloaded && preloaded.counters;
  if (!counters) {
    const counterSnap = await DAILY.doc(`${shopId}__${date}`).get();
    counters = counterSnap.exists ? counterSnap.data() : {};
  }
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

/* ---------- Push subscriptions & settings ---------- */

const subscriptionId = (orderId, endpoint) =>
  crypto.createHash('sha256').update(`${orderId}|${endpoint}`).digest('hex');

async function savePushSubscription(orderId, shopId, subscription) {
  if (!subscription || typeof subscription !== 'object') return null;
  const endpoint = String(subscription.endpoint || '').trim();
  const p256dh = String(subscription.p256dh || '').trim();
  const auth = String(subscription.auth || '').trim();
  if (!endpoint || !p256dh || !auth) return null;
  const id = subscriptionId(orderId, endpoint);
  const data = {
    shop_id: String(shopId),
    order_id: String(orderId),
    endpoint,
    p256dh,
    auth,
    created_at: nowIso()
  };
  await PUSH.doc(id).set(data, { merge: true });
  return { id, ...data };
}

async function listPushSubscriptions(orderId) {
  const snap = await PUSH.where('order_id', '==', String(orderId)).get();
  return snap.docs.map(withId);
}

async function deletePushSubscription(id) {
  await PUSH.doc(String(id)).delete();
}

async function deletePushSubscriptionsForOrder(orderId) {
  const snap = await PUSH.where('order_id', '==', String(orderId)).get();
  if (snap.empty) return;
  const batch = firestore.batch();
  snap.docs.forEach((doc) => batch.delete(doc.ref));
  await batch.commit();
}

async function getSetting(key) {
  const snap = await SETTINGS.doc(String(key)).get();
  return snap.exists ? snap.data().value : null;
}

async function setSetting(key, value) {
  await SETTINGS.doc(String(key)).set({ value: String(value) }, { merge: true });
}

/* ---------- Test / cleanup helper ---------- */

async function deleteQuery(query) {
  const snap = await query.get();
  const docs = snap.docs;
  for (let i = 0; i < docs.length; i += 400) {
    const batch = firestore.batch();
    docs.slice(i, i + 400).forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
  }
}

async function deleteShopCascade(shopId) {
  const id = String(shopId);
  const orders = await ORDERS.where('shop_id', '==', id).get();
  for (const doc of orders.docs) {
    await deleteQuery(PUSH.where('order_id', '==', doc.id));
  }
  await deleteQuery(ORDERS.where('shop_id', '==', id));
  await deleteQuery(PUSH.where('shop_id', '==', id));
  await deleteQuery(EVENTS.where('shop_id', '==', id));
  await deleteQuery(DAILY.where('shop_id', '==', id));
  await SHOPS.doc(id).delete();
  invalidateShopCache(id);
}

/* ---------- Seed ---------- */

const DEMO_REVIEW_URL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('كافيه الرابية عمّان')}`;

// Direct Google Maps place page for Holy Smash Burger (Mecca St, Amman).
// Canonical place URL (coordinates 31.9738477, 35.8410213) — opens the restaurant listing directly.
const HOLY_SMASH_MAPS_URL = 'https://www.google.com/maps/place/Holy+smash+burger/@31.9738477,35.8410213,17z/data=!3m1!4b1!4m6!3m5!1s0x151ca1e85b23bd41:0x6dbff9829ad3edf9!8m2!3d31.9738477!4d35.8410213!16s%2Fg%2F11z9b0px7h?entry=ttu&g_ep=EgoyMDI2MTIxNi4wIKXMDSoASAFQAw%3D%3D';
const OLD_HOLY_SMASH_SEARCH_URL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Holy Smash Burger Mecca St Amman')}`;
const OLD_HOLY_SMASH_PLACE_ID_URL = 'https://www.google.com/maps/place/?q=place_id:ChIJQb0jW-ihHBUR-e3TmoL5v20';

async function ensurePilotShop() {
  let pilot = await getShopBySlug('holy-smash');
  if (!pilot) {
    pilot = await createShop({
      slug: 'holy-smash',
      nameAr: 'هولي سماش برجر',
      nameEn: 'Holy Smash Burger',
      pin: '1234',
      eta: 8,
      googleReviewUrl: HOLY_SMASH_MAPS_URL,
      theme: 'holysmash'
    });
    console.log('Created pilot shop holy-smash (PIN 1234, ETA 8 min) — replace PIN from /admin');
    return pilot;
  }

  const updates = {};
  if (pilot.theme !== 'holysmash') updates.theme = 'holysmash';
  const review = String(pilot.google_review_url || '');
  let reviewHost = '';
  let decodedReview = review;
  try {
    reviewHost = new URL(review).hostname;
    decodedReview = decodeURIComponent(review);
  } catch {}
  const wasOldMapUrl = review === OLD_HOLY_SMASH_SEARCH_URL
    || review === OLD_HOLY_SMASH_PLACE_ID_URL
    || (/^(www\.)?google\.[a-z.]+$/i.test(reviewHost)
      && /\/maps\/search/i.test(review)
      && /holy\s*smash/i.test(decodedReview));
  if (wasOldMapUrl) updates.googleReviewUrl = HOLY_SMASH_MAPS_URL;

  if (Object.keys(updates).length) {
    await updateShop(pilot.id, updates);
    pilot = await getShopBySlug('holy-smash');
  }
  return pilot;
}

async function seedDemo() {
  let demo = await getShopBySlug('rabieh');
  if (!demo) {
    demo = await createShop({
      slug: 'rabieh',
      nameAr: 'كافيه الرابية',
      nameEn: 'Al Rabieh Café',
      pin: '1234',
      eta: 7,
      googleReviewUrl: DEMO_REVIEW_URL
    });
    console.log('Created demo shop rabieh (PIN 1234)');
  }
  await ensurePilotShop();

  const existing = await listOrdersForDate(demo.id);
  if (existing.length === 0) {
    const now = Date.now();
    const plus = (seconds) => new Date(now + seconds * 1000).toISOString();

    await createTrackingOrder(demo, 1, { displayNumber: 1, eta: 5, createdAt: plus(-3 * 60) });
    const second = await createTrackingOrder(demo, 2, { displayNumber: 2, eta: 10, createdAt: plus(-8 * 60) });
    await advanceOrder(second.id, demo.id);
    const third = await createTrackingOrder(demo, 3, { displayNumber: 3, eta: 15, createdAt: plus(-14 * 60) });
    await advanceOrder(third.id, demo.id);
    await advanceOrder(third.id, demo.id);
    console.log('Seeded 3 demo orders (#1 preparing, #2 ready, #3 collected)');
  } else {
    console.log('Demo shop already has orders today; not seeding more.');
  }
  return demo;
}

module.exports = {
  firestore,
  businessDate,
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
  markLastSeen,
  countOrderEvents,
  statsForShop,
  savePushSubscription,
  listPushSubscriptions,
  deletePushSubscription,
  deletePushSubscriptionsForOrder,
  getSetting,
  setSetting,
  deleteShopCascade,
  ensurePilotShop,
  seedDemo
};
