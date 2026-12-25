'use strict';

const path = require('path');
const os = require('os');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');

const {
  nowIso,
  businessDate,
  verifyPin,
  getShopBySlug,
  getShopById,
  listShops,
  createShop,
  updateShop,
  getOrderById,
  getOrderByToken,
  lookupOrTrackOrder,
  rateOrder,
  advanceOrder,
  undoOrder,
  cancelOrder,
  listOrdersForDate,
  addEvent,
  getDailyCounters,
  touchLastSeen,
  statsForShop,
  savePushSubscription,
  deletePushSubscriptionsForOrder,
  ensurePilotShop
} = require('./db');
const push = require('./push');
const views = require('./views');

const app = express();

let initPromise = null;
function ensureInit() {
  if (!initPromise) {
    initPromise = ensurePilotShop().catch((error) => {
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}
const PORT = Number(process.env.PORT) || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-secret-change-me';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'balawait-admin';
const COOKIE_SHOP = 'bw_shop';
const COOKIE_ADMIN = 'bw_admin';
const COOKIE_LANG = 'bw_lang';

if (process.env.NODE_ENV === 'production') {
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET === 'dev-secret-change-me') {
    console.error('Refusing to start: set a real SESSION_SECRET in production.');
    process.exit(1);
  }
  if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD === 'balawait-admin') {
    console.error('Refusing to start: set a real ADMIN_PASSWORD in production.');
    process.exit(1);
  }
}

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.urlencoded({ extended: false, limit: '32kb' }));
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
app.use(async (req, res, next) => {
  try {
    await ensureInit();
    next();
  } catch (error) {
    next(error);
  }
});

/* ---------- Sessions ---------- */

function signSession(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifySession(value) {
  if (!value || !value.includes('.')) return null;
  const [data, sig] = value.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function readCookie(req, name) {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

function cookieOptions(maxAge) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge
  };
}

function setShopSession(res, shop) {
  const token = signSession({
    role: 'shop',
    shopId: String(shop.id),
    slug: shop.slug,
    exp: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60
  });
  res.cookie(COOKIE_SHOP, token, cookieOptions(30 * 24 * 60 * 60 * 1000));
}

function setAdminSession(res) {
  const token = signSession({
    role: 'admin',
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60
  });
  res.cookie(COOKIE_ADMIN, token, cookieOptions(12 * 60 * 60 * 1000));
}

function getShopSession(req) {
  const payload = verifySession(readCookie(req, COOKIE_SHOP));
  return payload && payload.role === 'shop' ? payload : null;
}

function getAdminSession(req) {
  const payload = verifySession(readCookie(req, COOKIE_ADMIN));
  return payload && payload.role === 'admin' ? payload : null;
}

function getLang(req) {
  if (req.query && (req.query.lang === 'en' || req.query.lang === 'ar')) return req.query.lang;
  if (req.body && (req.body.lang === 'en' || req.body.lang === 'ar')) return req.body.lang;
  return readCookie(req, COOKIE_LANG) === 'en' ? 'en' : 'ar';
}

function setLangCookie(res, lang) {
  res.cookie(COOKIE_LANG, lang === 'en' ? 'en' : 'ar', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 180 * 24 * 60 * 60 * 1000
  });
}

/* ---------- Small helpers ---------- */

const rateBuckets = new Map();

function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const recent = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  recent.push(now);
  rateBuckets.set(key, recent);
  if (rateBuckets.size > 5000) {
    for (const [k, times] of rateBuckets) {
      if (!times.some((t) => now - t < windowMs)) rateBuckets.delete(k);
    }
  }
  return recent.length <= limit;
}

const clientKey = (req) => req.ip || req.socket.remoteAddress || 'unknown';

function parseOrderNumber(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return null;
  if (!/^\d{1,4}$/.test(text)) return NaN;
  const number = Number.parseInt(text, 10);
  return number >= 1 && number <= 9999 ? number : NaN;
}

const isHttpUrl = (value) => /^https?:\/\/[^\s]+$/i.test(String(value || '').trim());

const baseUrl = (req) =>
  (process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

const OK = {
  advanced: 'تم تحديث الطلب.',
  undone: 'تم التراجع خطوة.',
  cancelled: 'تم إلغاء الطلب.',
  collected: 'تم تسليم الطلب — بتطلع للزبون شاشة التقييم.',
  shop_created: 'تم إنشاء المحل.',
  shop_updated: 'تم تحديث المحل.'
};

const ERR = {
  pin: 'الرمز غلط. جرّب مرة ثانية.',
  rate: 'محاولات كثيرة. جرّب بعد شوي.',
  undo_late: 'ما فيك تراجع بعد 30 ثانية.',
  undo_none: 'ما في خطوة سابقة.',
  not_found: 'الطلب مش موجود.',
  lookup: 'ما لقينا طلب بهذا الرقم اليوم. تأكد من الرقم أو اسأل الموظف.',
  cancelled: 'هذا الطلب ملغي — احكي مع الموظف.',
  slug: 'الرابط مستخدم أو غير صالح.',
  shop: 'بيانات المحل ناقصة أو رابط جوجل غير صالح.',
  admin: 'كلمة المرور غلط.',
  server: 'صار خطأ. جرّب مرة ثانية.'
};

/* ---------- Manifests (PWA) ---------- */

function manifestFor({ name, startUrl, theme = views.THEMES.balawait }) {
  return {
    name,
    short_name: theme.key === 'holysmash' ? 'Holy Smash' : 'BalaWait',
    description: 'تابع حالة طلبك واعرف وقت الجهوزية بدون تطبيق.',
    start_url: startUrl,
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: theme.background,
    theme_color: theme.themeColor,
    lang: 'ar',
    dir: 'rtl',
    icons: [
      { src: theme.icon192, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: theme.icon512, sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
    ]
  };
}

app.get('/manifest.webmanifest', (req, res) => {
  res.type('application/manifest+json').send(manifestFor({ name: 'BalaWait', startUrl: '/' }));
});

app.get('/staff/:slug/manifest.webmanifest', async (req, res) => {
  const shop = await getShopBySlug(req.params.slug);
  if (!shop) return res.status(404).json({ error: 'not_found' });
  const theme = views.themeOf(shop);
  res.type('application/manifest+json').send(manifestFor({
    name: theme.key === 'holysmash' ? 'Holy Smash Burger — Staff' : `BalaWait — ${shop.name_ar}`,
    startUrl: `/staff/${shop.slug}`,
    theme
  }));
});

app.get('/s/:slug/manifest.webmanifest', async (req, res) => {
  const shop = await getShopBySlug(req.params.slug);
  if (!shop) return res.status(404).json({ error: 'not_found' });
  const theme = views.themeOf(shop);
  res.type('application/manifest+json').send(manifestFor({
    name: theme.key === 'holysmash' ? 'Holy Smash Burger' : `${shop.name_ar} — BalaWait`,
    startUrl: `/s/${shop.slug}`,
    theme
  }));
});

/* ---------- Customer ---------- */

app.get('/lang/:lang', (req, res) => {
  const lang = req.params.lang === 'en' ? 'en' : 'ar';
  setLangCookie(res, lang);
  let next = String(req.query.next || '/');
  if (!next.startsWith('/') || next.startsWith('//')) next = '/';
  res.redirect(next);
});

const CUSTOMER_ERR_CODES = ['rate', 'invalid', 'cancelled', 'server', 'lookup'];

app.get('/s/:slug', async (req, res) => {
  const shop = await getShopBySlug(req.params.slug);
  if (!shop) return res.status(404).send(views.notFoundPage());
  const lang = getLang(req);
  if (req.query.lang === 'en' || req.query.lang === 'ar') setLangCookie(res, lang);
  const errCode = CUSTOMER_ERR_CODES.includes(String(req.query.err)) ? String(req.query.err) : null;
  const error = errCode ? views.customerErrorMessage(lang, errCode) : null;
  res.send(views.customerLookupPage(shop, { lang, next: `/s/${shop.slug}`, error }));
});

app.post('/s/:slug', async (req, res) => {
  const shop = await getShopBySlug(req.params.slug);
  if (!shop) return res.status(404).send(views.notFoundPage());
  const lang = getLang(req);
  if (req.body.lang === 'en' || req.body.lang === 'ar') setLangCookie(res, lang);
  const lookupUrl = `/s/${encodeURIComponent(shop.slug)}`;

  // Always redirect after POST (PRG): refreshing any customer screen stays on a GET URL.
  if (!rateLimit(`lookup:${clientKey(req)}:${shop.id}`, 20, 60 * 1000)) {
    return res.redirect(303, `${lookupUrl}?err=rate`);
  }

  const number = parseOrderNumber(req.body.number);
  if (!Number.isFinite(number)) {
    return res.redirect(303, `${lookupUrl}?err=invalid`);
  }

  let result;
  try {
    result = await lookupOrTrackOrder(shop, number, undefined, lang);
  } catch (error) {
    console.error(error);
    return res.redirect(303, `${lookupUrl}?err=server`);
  }

  const order = result.order;
  if (!order) {
    await addEvent(shop.id, null, 'lookup_fail', { number });
    return res.redirect(303, `${lookupUrl}?err=lookup`);
  }

  if (order.status === 'cancelled') {
    await addEvent(shop.id, order.id, 'lookup_fail', { number, reason: 'cancelled' });
    return res.redirect(303, `${lookupUrl}?err=cancelled`);
  }

  await addEvent(shop.id, order.id, 'lookup_ok', { number, created: result.created });
  if (result.created) {
    await addEvent(shop.id, order.id, 'tracking_started', { number });
  }

  if (['new', 'preparing'].includes(order.status)) {
    return res.redirect(303, `/o/${order.token}?step=notify`);
  }

  res.redirect(303, `/o/${order.token}`);
});

app.get('/o/:token', async (req, res) => {
  const order = await getOrderByToken(req.params.token);
  if (!order) return res.status(404).send(views.notFoundPage());
  const shop = await getShopById(order.shop_id);
  if (!shop) return res.status(404).send(views.notFoundPage());
  const lang = getLang(req);
  if (req.query.lang === 'en' || req.query.lang === 'ar') setLangCookie(res, lang);
  await addEvent(order.shop_id, order.id, 'page_open', {});
  if (req.query.step === 'notify' && ['new', 'preparing'].includes(order.status)) {
    return res.send(views.customerNotifyPage(shop, order, { lang, next: `/o/${order.token}?step=notify` }));
  }
  res.send(views.customerStatusPage(shop, order, { lang, next: `/o/${order.token}` }));
});

app.get('/api/orders/:token', async (req, res) => {
  const order = await getOrderByToken(req.params.token);
  if (!order) return res.status(404).json({ error: 'not_found' });
  const shop = await getShopById(order.shop_id);
  await touchLastSeen(order);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    status: order.status,
    displayNumber: Number(order.display_number),
    etaMin: Number(order.eta_min),
    createdAt: order.created_at,
    readyAt: new Date(Date.parse(order.created_at) + Number(order.eta_min) * 60000).toISOString(),
    collectedAt: order.collected_at || null,
    rating: order.rating ? Number(order.rating) : null,
    googleReviewUrl: shop ? shop.google_review_url || null : null,
    shopName: order.shop_name_ar || (shop ? shop.name_ar : null),
    shopSlug: shop ? shop.slug : null
  });
});

app.post('/api/orders/:token/rate', async (req, res) => {
  const order = await getOrderByToken(req.params.token);
  if (!order) return res.status(404).json({ error: 'not_found' });
  const value = Number(req.body && req.body.rating);
  if (!Number.isInteger(value) || value < 1 || value > 5) {
    return res.status(400).json({ error: 'invalid_rating' });
  }
  const result = await rateOrder(order.token, value);
  if (result.error) return res.status(400).json({ error: result.error });
  const shop = await getShopById(order.shop_id);
  res.json({
    ok: true,
    rating: value,
    redirectUrl: shop && shop.google_review_url ? shop.google_review_url : null
  });
});

/* ---------- Push notifications ---------- */

app.get('/api/push/key', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const publicKey = await push.getPublicKey();
    res.json({ publicKey });
  } catch (error) {
    console.error('push key error:', error);
    res.status(500).json({ error: 'push_unavailable' });
  }
});

app.post('/api/push/subscribe', async (req, res) => {
  const token = String((req.body && req.body.token) || '').trim();
  const subscription = req.body && req.body.subscription;
  const order = token ? await getOrderByToken(token) : null;
  if (!order) return res.status(404).json({ error: 'not_found' });
  if (order.status === 'cancelled') return res.status(409).json({ error: 'cancelled' });

  const endpoint = subscription && typeof subscription.endpoint === 'string' ? subscription.endpoint.trim() : '';
  const keys = subscription && subscription.keys ? subscription.keys : {};
  if (!/^https:\/\//i.test(endpoint) || !keys.p256dh || !keys.auth) {
    return res.status(400).json({ error: 'invalid_subscription' });
  }

  await savePushSubscription(order.id, order.shop_id, {
    endpoint,
    p256dh: String(keys.p256dh),
    auth: String(keys.auth)
  });
  const wantsTest = Boolean(req.body && req.body.test);
  await addEvent(order.shop_id, order.id, 'push_subscribed', { test: wantsTest });

  const response = { ok: true };
  if (wantsTest) {
    response.testSent = false;
    try {
      const shop = await getShopById(order.shop_id);
      const summary = await push.sendWelcomePush(order, shop);
      response.testSent = summary.sent > 0;
      if (!response.testSent) console.warn('welcome push not delivered:', JSON.stringify(summary));
    } catch (error) {
      console.warn('welcome push error:', error && error.message);
    }
  }
  res.json(response);
});

/* ---------- Staff ---------- */

const requireShop = async (req, res, next) => {
  try {
    const shop = await getShopBySlug(req.params.slug);
    if (!shop) return res.status(404).send(views.notFoundPage());
    const session = getShopSession(req);
    if (!session || String(session.shopId) !== String(shop.id)) {
      return res.redirect(`/staff/${shop.slug}`);
    }
    req.shop = shop;
    next();
  } catch (error) {
    next(error);
  }
};

const requireShopApi = async (req, res, next) => {
  try {
    const shop = await getShopBySlug(req.params.slug);
    if (!shop) return res.status(404).json({ error: 'not_found' });
    const session = getShopSession(req);
    if (!session || String(session.shopId) !== String(shop.id)) {
      return res.status(401).json({ error: 'unauthorized' });
    }
    req.shop = shop;
    next();
  } catch (error) {
    next(error);
  }
};

app.get('/staff', async (req, res) => {
  const shops = await listShops();
  const lang = getLang(req);
  if (req.query.lang === 'en' || req.query.lang === 'ar') setLangCookie(res, lang);
  res.send(views.staffChooserPage(shops, { lang }));
});

app.get('/staff/:slug', async (req, res) => {
  const shop = await getShopBySlug(req.params.slug);
  if (!shop) return res.status(404).send(views.notFoundPage());

  const lang = getLang(req);
  if (req.query.lang === 'en' || req.query.lang === 'ar') setLangCookie(res, lang);
  const session = getShopSession(req);
  if (!session || String(session.shopId) !== String(shop.id)) {
    return res.send(views.staffLoginPage(shop, { lang }));
  }

  const date = businessDate();
  const counters = await getDailyCounters(shop.id, date);
  const version = Number(counters.board_version || 0);
  const orders = await listOrdersForDate(shop.id, date);
  const stats = await statsForShop(shop.id, date, { orders, counters });
  const message = req.query.ok ? views.staffText(lang, String(req.query.ok)) : null;
  const error = req.query.err ? views.staffText(lang, String(req.query.err)) : null;
  res.send(views.staffBoardPage(shop, orders, stats, { message, error, lang, version }));
});

app.get('/api/staff/:slug/board', requireShopApi, async (req, res) => {
  const { shop } = req;
  const lang = getLang(req);
  const date = businessDate();
  const counters = await getDailyCounters(shop.id, date);
  const version = Number(counters.board_version || 0);
  res.setHeader('Cache-Control', 'no-store');

  // Cheap poll: one daily-counter read. Only re-read today's orders when something changed.
  const sinceRaw = req.query.since;
  const since = sinceRaw != null && sinceRaw !== '' ? Number(sinceRaw) : null;
  if (since != null && Number.isFinite(since) && since === version) {
    return res.json({ ok: true, unchanged: true, version, updatedAt: nowIso() });
  }

  const orders = await listOrdersForDate(shop.id, date);
  const stats = await statsForShop(shop.id, date, { orders, counters });
  const fragments = views.staffBoardSections(shop, orders, stats, lang);
  res.json({
    ok: true,
    unchanged: false,
    version,
    updatedAt: nowIso(),
    counts: fragments.counts,
    sections: fragments.sections
  });
});

app.post('/staff/:slug/login', async (req, res) => {
  const shop = await getShopBySlug(req.params.slug);
  if (!shop) return res.status(404).send(views.notFoundPage());
  const lang = getLang(req);

  if (!rateLimit(`pin:${clientKey(req)}:${shop.id}`, 8, 15 * 60 * 1000)) {
    return res.status(429).send(views.staffLoginPage(shop, { error: views.staffText(lang, 'rate'), lang }));
  }

  if (!verifyPin(req.body.pin || '', shop.pin_hash)) {
    return res.status(401).send(views.staffLoginPage(shop, { error: views.staffText(lang, 'pin'), lang }));
  }

  setShopSession(res, shop);
  res.redirect(`/staff/${shop.slug}`);
});

app.post('/staff/:slug/logout', (req, res) => {
  res.clearCookie(COOKIE_SHOP, { path: '/' });
  res.redirect(`/staff/${req.params.slug}`);
});

app.post('/staff/:slug/orders/:id/advance', requireShop, async (req, res) => {
  const order = await getOrderById(req.params.id);
  if (!order || String(order.shop_id) !== String(req.shop.id)) {
    return res.redirect(`/staff/${req.shop.slug}?err=not_found`);
  }
  const updated = await advanceOrder(order.id, req.shop.id);

  if (updated && updated.status === 'ready') {
    try {
      const summary = await push.sendReadyPush(updated, req.shop);
      if (summary && summary.total > 0) {
        await addEvent(req.shop.id, updated.id, 'ready_push', summary);
        if (summary.failed > 0) console.warn('ready push incomplete:', JSON.stringify(summary));
      }
    } catch (error) {
      console.warn('ready push error:', error && error.message);
    }
  }

  if (updated && updated.status === 'collected') {
    try {
      await deletePushSubscriptionsForOrder(updated.id);
    } catch {}
  }

  const ok = updated && updated.status === 'collected' ? 'collected' : 'advanced';
  res.redirect(`/staff/${req.shop.slug}?ok=${ok}`);
});

app.post('/staff/:slug/orders/:id/undo', requireShop, async (req, res) => {
  const result = await undoOrder(req.params.id, req.shop.id);
  res.redirect(`/staff/${req.shop.slug}?${result.ok ? 'ok=undone' : `err=${result.reason === 'too_late' ? 'undo_late' : 'undo_none'}`}`);
});

app.post('/staff/:slug/orders/:id/cancel', requireShop, async (req, res) => {
  const updated = await cancelOrder(req.params.id, req.shop.id);
  if (updated && updated.status === 'cancelled') {
    try {
      await deletePushSubscriptionsForOrder(updated.id);
    } catch {}
  }
  res.redirect(`/staff/${req.shop.slug}?ok=cancelled`);
});

/* ---------- Admin ---------- */

const requireAdmin = (req, res, next) => {
  if (!getAdminSession(req)) return res.redirect('/admin');
  next();
};

app.get('/admin', async (req, res) => {
  if (!getAdminSession(req)) return res.send(views.adminLoginPage());
  const shops = await listShops();
  const message = OK[req.query.ok] || null;
  const error = ERR[req.query.err] || null;
  res.send(views.adminPage(shops, baseUrl(req), { message, error }));
});

app.post('/admin/login', (req, res) => {
  if (!rateLimit(`admin:${clientKey(req)}`, 5, 15 * 60 * 1000)) {
    return res.status(429).send(views.adminLoginPage({ error: ERR.rate }));
  }
  if (String(req.body.password || '') !== ADMIN_PASSWORD) {
    return res.status(401).send(views.adminLoginPage({ error: ERR.admin }));
  }
  setAdminSession(res);
  res.redirect('/admin');
});

app.post('/admin/logout', (req, res) => {
  res.clearCookie(COOKIE_ADMIN, { path: '/' });
  res.redirect('/admin');
});

function readShopForm(body) {
  const nameAr = String(body.name_ar || '').trim();
  const nameEn = String(body.name_en || '').trim();
  const pin = String(body.pin || '').trim();
  const eta = Math.min(45, Math.max(1, Number.parseInt(body.eta, 10) || 7));
  const rawReview = String(body.google_review_url || '').trim();
  const googleReviewUrl = rawReview ? rawReview : '';
  const theme = String(body.theme || 'balawait') === 'holysmash' ? 'holysmash' : 'balawait';
  return { nameAr, nameEn, pin, eta, rawReview, googleReviewUrl, theme };
}

app.post('/admin/shops', requireAdmin, async (req, res) => {
  const slug = String(req.body.slug || '').trim().toLowerCase();
  const form = readShopForm(req.body);

  if (
    !/^[a-z0-9-]{2,30}$/.test(slug) ||
    !form.nameAr ||
    !/^\d{4,8}$/.test(form.pin) ||
    (form.rawReview && !isHttpUrl(form.rawReview))
  ) {
    return res.redirect('/admin?err=shop');
  }

  try {
    await createShop({
      slug,
      nameAr: form.nameAr,
      nameEn: form.nameEn || null,
      pin: form.pin,
      eta: form.eta,
      googleReviewUrl: form.googleReviewUrl || null,
      theme: form.theme
    });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return res.redirect('/admin?err=slug');
    console.error(error);
    return res.redirect('/admin?err=server');
  }

  res.redirect('/admin?ok=shop_created');
});

app.get('/admin/shops/:id/edit', requireAdmin, async (req, res) => {
  const shop = await getShopById(req.params.id);
  if (!shop) return res.status(404).send(views.notFoundPage());
  const message = OK[req.query.ok] || null;
  const error = ERR[req.query.err] || null;
  res.send(views.adminEditShopPage(shop, { message, error }));
});

app.post('/admin/shops/:id', requireAdmin, async (req, res) => {
  const existing = await getShopById(req.params.id);
  if (!existing) return res.status(404).send(views.notFoundPage());
  const form = readShopForm(req.body);

  if (
    !form.nameAr ||
    (form.pin && !/^\d{4,8}$/.test(form.pin)) ||
    (form.rawReview && !isHttpUrl(form.rawReview))
  ) {
    return res.redirect(`/admin/shops/${encodeURIComponent(existing.id)}/edit?err=shop`);
  }

  try {
    await updateShop(existing.id, {
      nameAr: form.nameAr,
      nameEn: form.nameEn || null,
      pin: form.pin || null,
      eta: form.eta,
      googleReviewUrl: form.googleReviewUrl,
      theme: form.theme
    });
  } catch (error) {
    console.error(error);
    return res.redirect(`/admin/shops/${encodeURIComponent(existing.id)}/edit?err=server`);
  }

  res.redirect(`/admin/shops/${encodeURIComponent(existing.id)}/edit?ok=shop_updated`);
});

app.get('/admin/qr/:slug', requireAdmin, async (req, res, next) => {
  try {
    const shop = await getShopBySlug(req.params.slug);
    if (!shop) return res.status(404).send('Not found');
    const svg = await qrSvgFor(req, shop);
    res.type('image/svg+xml').send(svg);
  } catch (error) {
    next(error);
  }
});

/* ---------- Stand ---------- */

async function qrSvgFor(req, shop) {
  const url = `${baseUrl(req)}/s/${shop.slug}`;
  return QRCode.toString(url, {
    type: 'svg',
    margin: 1,
    width: 600,
    errorCorrectionLevel: 'M',
    color: { dark: '#1F3A5F', light: '#FFFFFF' }
  });
}

app.get('/stand/:slug', async (req, res, next) => {
  try {
    const shop = await getShopBySlug(req.params.slug);
    if (!shop) return res.status(404).send(views.notFoundPage());
    const svg = await qrSvgFor(req, shop);
    res.send(views.standPage(shop, svg));
  } catch (error) {
    next(error);
  }
});

/* ---------- Home / health ---------- */

app.get('/', (req, res) => res.send(views.homePage()));
app.get('/health', (req, res) => res.json({ ok: true, at: nowIso(), db: 'firestore' }));

/* ---------- Errors ---------- */

app.use((req, res) => res.status(404).send(views.notFoundPage()));

app.use((error, req, res, next) => {
  console.error(error);
  if (req.path.startsWith('/api/')) return res.status(500).json({ error: 'server_error' });
  res.status(500).send(views.notFoundPage());
});

if (require.main === module) {
  ensureInit()
    .catch((error) => console.error('startup: could not ensure pilot shop:', error.message))
    .finally(() => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`BalaWait app (Firestore) on http://localhost:${PORT}`);
        const interfaces = os.networkInterfaces();
        for (const list of Object.values(interfaces)) {
          for (const net of list || []) {
            if (net.family === 'IPv4' && !net.internal) {
              console.log(`LAN: http://${net.address}:${PORT}`);
            }
          }
        }
      });
    });
}

module.exports = { app, ensureInit };
