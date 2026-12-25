'use strict';

import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import QRCode from 'qrcode-svg';
import views from '../../app/views.js';
import * as db from './db.js';
import * as push from './push.js';

const app = new Hono({ strict: false });

const COOKIE_SHOP = 'bw_shop';
const COOKIE_ADMIN = 'bw_admin';
const COOKIE_LANG = 'bw_lang';

/* ---------- Init (once per isolate) ---------- */

let initPromise = null;
function ensureInit(env) {
  if (!initPromise) {
    initPromise = db.ensurePilotShop(env).catch((error) => {
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}

/* ---------- Cookies & sessions (HMAC-SHA256 via Web Crypto) ---------- */

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const sessionKeyCache = new Map();

const toB64Url = (text) => db.bytesToBase64Url(encoder.encode(text));
const fromB64Url = (text) => decoder.decode(db.base64UrlToBytes(text));
const nowSec = () => Math.floor(Date.now() / 1000);
const isHttps = (c) => new URL(c.req.url).protocol === 'https:';

async function hmacKey(secret) {
  const key = String(secret || 'dev-secret-change-me');
  if (!sessionKeyCache.has(key)) {
    sessionKeyCache.set(key, await crypto.subtle.importKey(
      'raw',
      encoder.encode(key),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify']
    ));
  }
  return sessionKeyCache.get(key);
}

async function signSession(payload, env) {
  const data = toB64Url(JSON.stringify(payload));
  const key = await hmacKey(env.SESSION_SECRET);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return `${data}.${db.bytesToBase64Url(new Uint8Array(sig))}`;
}

async function verifySession(value, env) {
  if (!value || !String(value).includes('.')) return null;
  const [data, sig] = String(value).split('.');
  if (!data || !sig) return null;
  try {
    const key = await hmacKey(env.SESSION_SECRET);
    const ok = await crypto.subtle.verify('HMAC', key, db.base64UrlToBytes(sig), encoder.encode(data));
    if (!ok) return null;
    const payload = JSON.parse(fromB64Url(data));
    if (!payload.exp || payload.exp < nowSec()) return null;
    return payload;
  } catch {
    return null;
  }
}

function cookieOptions(c, maxAge) {
  return {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttps(c),
    path: '/',
    maxAge
  };
}

async function setShopSession(c, shop) {
  const token = await signSession({
    role: 'shop',
    shopId: String(shop.id),
    slug: shop.slug,
    exp: nowSec() + 30 * 24 * 60 * 60
  }, c.env);
  setCookie(c, COOKIE_SHOP, token, cookieOptions(c, 30 * 24 * 60 * 60));
}

async function setAdminSession(c) {
  const token = await signSession({ role: 'admin', exp: nowSec() + 12 * 60 * 60 }, c.env);
  setCookie(c, COOKIE_ADMIN, token, cookieOptions(c, 12 * 60 * 60));
}

async function getShopSession(c, shopId) {
  const payload = await verifySession(getCookie(c, COOKIE_SHOP), c.env);
  if (!payload || payload.role !== 'shop') return null;
  if (shopId != null && String(payload.shopId) !== String(shopId)) return null;
  return payload;
}

async function getAdminSession(c) {
  const payload = await verifySession(getCookie(c, COOKIE_ADMIN), c.env);
  return payload && payload.role === 'admin' ? payload : null;
}

function getLang(c, body = null) {
  const q = c.req.query('lang');
  if (q === 'en' || q === 'ar') return q;
  if (body && (body.lang === 'en' || body.lang === 'ar')) return body.lang;
  return getCookie(c, COOKIE_LANG) === 'en' ? 'en' : 'ar';
}

function setLangCookie(c, lang) {
  setCookie(c, COOKIE_LANG, lang === 'en' ? 'en' : 'ar', cookieOptions(c, 180 * 24 * 60 * 60));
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

function clientKey(c) {
  return c.req.header('cf-connecting-ip')
    || (c.req.header('x-forwarded-for') || '').split(',')[0].trim()
    || 'unknown';
}

function parseOrderNumber(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return null;
  if (!/^\d{1,4}$/.test(text)) return NaN;
  const number = Number.parseInt(text, 10);
  return number >= 1 && number <= 9999 ? number : NaN;
}

const isHttpUrl = (value) => /^https?:\/\/[^\s]+$/i.test(String(value || '').trim());

function baseUrl(c) {
  return (c.env.PUBLIC_BASE_URL || new URL(c.req.url).origin).replace(/\/$/, '');
}

async function readBody(c) {
  const ct = c.req.header('content-type') || '';
  try {
    if (ct.includes('application/json')) return (await c.req.json()) || {};
    return (await c.req.parseBody()) || {};
  } catch {
    return {};
  }
}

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

function manifestFor({ name, startUrl, theme = views.THEMES.balawait }) {
  return {
    name,
    short_name: theme.key === 'holysmash' ? 'Holy Smash' : 'DorakQR',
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

function qrSvgFor(c, shop) {
  const url = `${baseUrl(c)}/s/${shop.slug}`;
  const qrColor = views.themeOf(shop).key === 'holysmash' ? '#2A1416' : '#1F3A5F';
  const qr = new QRCode({
    content: url,
    padding: 1,
    width: 600,
    height: 600,
    color: qrColor,
    background: '#FFFFFF',
    ecl: 'M',
    join: true,
    pretty: false,
    xmlDeclaration: false,
    // svg-viewbox is required for inline SVG (the /stand page scales it with CSS); without a
    // viewBox the 600px QR was clipped to the 52mm box and wasn't scannable.
    container: 'svg-viewbox'
  });
  return qr.svg();
}

/* ---------- Global middleware (canonical host + seed + error handling) ---------- */

const CANONICAL_HOST = 'dorakqr.com';

app.use('*', async (c, next) => {
  const url = new URL(c.req.url);
  // wrangler dev rewrites local requests to the dorakqr.com route; PUBLIC_BASE_URL=http://localhost:8787
  // marks local dev so HTTP isn't force-upgraded there (production uses https://dorakqr.com).
  const devBase = /^http:\/\//i.test(String(c.env.PUBLIC_BASE_URL || ''));
  const localHost = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1' || url.hostname === '[::1]';
  const insecure = url.protocol === 'http:' && !localHost && !devBase;
  const isWww = url.hostname === `www.${CANONICAL_HOST}`;
  if (insecure || isWww) {
    url.protocol = 'https:';
    if (isWww) url.hostname = CANONICAL_HOST;
    return c.redirect(url.toString(), 301);
  }
  await next();
});

app.use('*', async (c, next) => {
  await ensureInit(c.env);
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'same-origin');
});

app.onError((error, c) => {
  console.error(error);
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'server_error' }, 500);
  return c.html(views.notFoundPage(), 500);
});

app.notFound((c) => c.html(views.notFoundPage(), 404));

/* ---------- Manifests ---------- */

app.get('/manifest.webmanifest', (c) => c.json(
  manifestFor({ name: 'DorakQR', startUrl: '/' }),
  200,
  { 'Content-Type': 'application/manifest+json' }
));

app.get('/staff/:slug/manifest.webmanifest', async (c) => {
  const shop = await db.getShopBySlug(c.env, c.req.param('slug'));
  if (!shop) return c.json({ error: 'not_found' }, 404);
  const theme = views.themeOf(shop);
  return c.json(
    manifestFor({
      name: theme.key === 'holysmash' ? 'Holy Smash Burger — Staff' : `DorakQR — ${shop.name_ar}`,
      startUrl: `/staff/${shop.slug}`,
      theme
    }),
    200,
    { 'Content-Type': 'application/manifest+json' }
  );
});

app.get('/s/:slug/manifest.webmanifest', async (c) => {
  const shop = await db.getShopBySlug(c.env, c.req.param('slug'));
  if (!shop) return c.json({ error: 'not_found' }, 404);
  const theme = views.themeOf(shop);
  return c.json(
    manifestFor({
      name: theme.key === 'holysmash' ? 'Holy Smash Burger' : `${shop.name_ar} — DorakQR`,
      startUrl: `/s/${shop.slug}`,
      theme
    }),
    200,
    { 'Content-Type': 'application/manifest+json' }
  );
});

/* ---------- Customer ---------- */

const CUSTOMER_ERR_CODES = ['rate', 'invalid', 'cancelled', 'server', 'lookup'];

app.get('/lang/:lang', (c) => {
  const lang = c.req.param('lang') === 'en' ? 'en' : 'ar';
  setLangCookie(c, lang);
  let next = String(c.req.query('next') || '/');
  if (!next.startsWith('/') || next.startsWith('//')) next = '/';
  return c.redirect(next, 302);
});

app.get('/s/:slug', async (c) => {
  const shop = await db.getShopBySlug(c.env, c.req.param('slug'));
  if (!shop) return c.html(views.notFoundPage(), 404);
  const lang = getLang(c);
  if (c.req.query('lang') === 'en' || c.req.query('lang') === 'ar') setLangCookie(c, lang);
  const errCode = CUSTOMER_ERR_CODES.includes(String(c.req.query('err'))) ? String(c.req.query('err')) : null;
  const error = errCode ? views.customerErrorMessage(lang, errCode) : null;
  return c.html(views.customerLookupPage(shop, { lang, next: `/s/${shop.slug}`, error }));
});

app.post('/s/:slug', async (c) => {
  const shop = await db.getShopBySlug(c.env, c.req.param('slug'));
  if (!shop) return c.html(views.notFoundPage(), 404);
  const body = await readBody(c);
  const lang = getLang(c, body);
  if (body.lang === 'en' || body.lang === 'ar') setLangCookie(c, lang);
  const lookupUrl = `/s/${encodeURIComponent(shop.slug)}`;

  if (!rateLimit(`lookup:${clientKey(c)}:${shop.id}`, 20, 60 * 1000)) {
    return c.redirect(`${lookupUrl}?err=rate`, 303);
  }

  const number = parseOrderNumber(body.number);
  if (!Number.isFinite(number)) {
    return c.redirect(`${lookupUrl}?err=invalid`, 303);
  }

  let result;
  try {
    result = await db.lookupOrTrackOrder(c.env, shop, number, undefined, lang);
  } catch (error) {
    console.error(error);
    return c.redirect(`${lookupUrl}?err=server`, 303);
  }

  const order = result.order;
  if (!order) {
    await db.addEvent(c.env, shop.id, null, 'lookup_fail', { number });
    return c.redirect(`${lookupUrl}?err=lookup`, 303);
  }

  if (order.status === 'cancelled') {
    await db.addEvent(c.env, shop.id, order.id, 'lookup_fail', { number, reason: 'cancelled' });
    return c.redirect(`${lookupUrl}?err=cancelled`, 303);
  }

  await db.addEvent(c.env, shop.id, order.id, 'lookup_ok', { number, created: result.created });

  if (['new', 'preparing'].includes(order.status)) {
    return c.redirect(`/o/${order.token}?step=notify`, 303);
  }
  return c.redirect(`/o/${order.token}`, 303);
});

app.get('/o/:token', async (c) => {
  const order = await db.getOrderByToken(c.env, c.req.param('token'));
  if (!order) return c.html(views.notFoundPage(), 404);
  const shop = await db.getShopById(c.env, order.shop_id);
  if (!shop) return c.html(views.notFoundPage(), 404);
  const lang = getLang(c);
  if (c.req.query('lang') === 'en' || c.req.query('lang') === 'ar') setLangCookie(c, lang);
  await db.addEvent(c.env, order.shop_id, order.id, 'page_open', {});
  if (c.req.query('step') === 'notify' && ['new', 'preparing'].includes(order.status)) {
    return c.html(views.customerNotifyPage(shop, order, { lang, next: `/o/${order.token}?step=notify` }));
  }
  return c.html(views.customerStatusPage(shop, order, { lang, next: `/o/${order.token}` }));
});

app.get('/api/orders/:token', async (c) => {
  const order = await db.getOrderByToken(c.env, c.req.param('token'));
  if (!order) return c.json({ error: 'not_found' }, 404);
  const shop = await db.getShopById(c.env, order.shop_id);
  // Presence writes were removed: last_seen_at is unused, and skipping them saves D1 writes per poll.
  c.header('Cache-Control', 'no-store');
  return c.json({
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

app.post('/api/orders/:token/rate', async (c) => {
  const order = await db.getOrderByToken(c.env, c.req.param('token'));
  if (!order) return c.json({ error: 'not_found' }, 404);
  const body = await readBody(c);
  const value = Number(body.rating);
  if (!Number.isInteger(value) || value < 1 || value > 5) {
    return c.json({ error: 'invalid_rating' }, 400);
  }
  const result = await db.rateOrder(c.env, order.token, value);
  if (result.error) return c.json({ error: result.error }, 400);
  const shop = await db.getShopById(c.env, order.shop_id);
  return c.json({
    ok: true,
    rating: value,
    redirectUrl: shop && shop.google_review_url ? shop.google_review_url : null
  });
});

/* ---------- Push notifications ---------- */

app.get('/api/push/key', async (c) => {
  try {
    c.header('Cache-Control', 'no-store');
    const publicKey = await push.getPublicKey(c.env);
    return c.json({ publicKey });
  } catch (error) {
    console.error('push key error:', error);
    return c.json({ error: 'push_unavailable' }, 500);
  }
});

app.post('/api/push/subscribe', async (c) => {
  const body = await readBody(c);
  const token = String(body.token || '').trim();
  const subscription = body.subscription;
  const order = token ? await db.getOrderByToken(c.env, token) : null;
  if (!order) return c.json({ error: 'not_found' }, 404);
  if (order.status === 'cancelled') return c.json({ error: 'cancelled' }, 409);

  const endpoint = subscription && typeof subscription.endpoint === 'string' ? subscription.endpoint.trim() : '';
  const keys = subscription && subscription.keys ? subscription.keys : {};
  if (!/^https:\/\//i.test(endpoint) || !keys.p256dh || !keys.auth) {
    return c.json({ error: 'invalid_subscription' }, 400);
  }

  await db.savePushSubscription(c.env, order.id, order.shop_id, {
    endpoint,
    p256dh: String(keys.p256dh),
    auth: String(keys.auth)
  });
  const wantsTest = Boolean(body.test);
  await db.addEvent(c.env, order.shop_id, order.id, 'push_subscribed', { test: wantsTest });

  const response = { ok: true };
  if (wantsTest) {
    response.testSent = false;
    try {
      const shop = await db.getShopById(c.env, order.shop_id);
      const summary = await push.sendWelcomePush(c.env, order, shop);
      response.testSent = summary.sent > 0;
      if (!response.testSent) console.warn('welcome push not delivered:', JSON.stringify(summary));
    } catch (error) {
      console.warn('welcome push error:', error && error.message);
    }
  }
  return c.json(response);
});

/* ---------- Staff ---------- */

const requireShop = async (c, next) => {
  const shop = await db.getShopBySlug(c.env, c.req.param('slug'));
  if (!shop) return c.html(views.notFoundPage(), 404);
  const session = await getShopSession(c, shop.id);
  if (!session) return c.redirect(`/staff/${shop.slug}`, 302);
  c.set('shop', shop);
  await next();
};

const requireShopApi = async (c, next) => {
  const shop = await db.getShopBySlug(c.env, c.req.param('slug'));
  if (!shop) return c.json({ error: 'not_found' }, 404);
  const session = await getShopSession(c, shop.id);
  if (!session) return c.json({ error: 'unauthorized' }, 401);
  c.set('shop', shop);
  await next();
};

app.get('/staff', async (c) => {
  const shops = await db.listShops(c.env);
  const lang = getLang(c);
  if (c.req.query('lang') === 'en' || c.req.query('lang') === 'ar') setLangCookie(c, lang);
  return c.html(views.staffChooserPage(shops, { lang }));
});

app.get('/staff/:slug', async (c) => {
  const shop = await db.getShopBySlug(c.env, c.req.param('slug'));
  if (!shop) return c.html(views.notFoundPage(), 404);
  const lang = getLang(c);
  if (c.req.query('lang') === 'en' || c.req.query('lang') === 'ar') setLangCookie(c, lang);
  const session = await getShopSession(c, shop.id);
  if (!session) return c.html(views.staffLoginPage(shop, { lang }));

  const date = db.businessDate();
  const counters = await db.getDailyCounters(c.env, shop.id, date);
  const version = Number(counters.board_version || 0);
  const orders = await db.listOrdersForDate(c.env, shop.id, date);
  const stats = await db.statsForShop(c.env, shop.id, date, { orders, counters });
  const message = c.req.query('ok') ? views.staffText(lang, String(c.req.query('ok'))) : null;
  const error = c.req.query('err') ? views.staffText(lang, String(c.req.query('err'))) : null;
  return c.html(views.staffBoardPage(shop, orders, stats, { message, error, lang, version }));
});

app.get('/api/staff/:slug/board', requireShopApi, async (c) => {
  const shop = c.get('shop');
  const lang = getLang(c);
  const date = db.businessDate();
  const counters = await db.getDailyCounters(c.env, shop.id, date);
  const version = Number(counters.board_version || 0);
  c.header('Cache-Control', 'no-store');

  const sinceRaw = c.req.query('since');
  const since = sinceRaw != null && sinceRaw !== '' ? Number(sinceRaw) : null;
  if (since != null && Number.isFinite(since) && since === version) {
    return c.json({ ok: true, unchanged: true, version, updatedAt: db.nowIso() });
  }

  const orders = await db.listOrdersForDate(c.env, shop.id, date);
  const stats = await db.statsForShop(c.env, shop.id, date, { orders, counters });
  const fragments = views.staffBoardSections(shop, orders, stats, lang);
  return c.json({
    ok: true,
    unchanged: false,
    version,
    updatedAt: db.nowIso(),
    counts: fragments.counts,
    sections: fragments.sections
  });
});

app.post('/staff/:slug/login', async (c) => {
  const shop = await db.getShopBySlug(c.env, c.req.param('slug'));
  if (!shop) return c.html(views.notFoundPage(), 404);
  const body = await readBody(c);
  const lang = getLang(c, body);

  if (!rateLimit(`pin:${clientKey(c)}:${shop.id}`, 8, 15 * 60 * 1000)) {
    return c.html(views.staffLoginPage(shop, { error: views.staffText(lang, 'rate'), lang }), 429);
  }
  const okPin = await db.verifyPin(body.pin || '', shop.pin_hash);
  if (!okPin) {
    return c.html(views.staffLoginPage(shop, { error: views.staffText(lang, 'pin'), lang }), 401);
  }

  await setShopSession(c, shop);
  return c.redirect(`/staff/${shop.slug}`, 302);
});

app.post('/staff/:slug/logout', (c) => {
  deleteCookie(c, COOKIE_SHOP, { path: '/' });
  return c.redirect(`/staff/${c.req.param('slug')}`, 302);
});

app.post('/staff/:slug/orders/:id/advance', requireShop, async (c) => {
  const shop = c.get('shop');
  const order = await db.getOrderById(c.env, c.req.param('id'));
  if (!order || String(order.shop_id) !== String(shop.id)) {
    return c.redirect(`/staff/${shop.slug}?err=not_found`, 302);
  }
  const updated = await db.advanceOrder(c.env, order.id, shop.id);

  if (updated && updated.status === 'ready') {
    try {
      const summary = await push.sendReadyPush(c.env, updated, shop);
      if (summary && summary.total > 0) {
        await db.addEvent(c.env, shop.id, updated.id, 'ready_push', summary);
        if (summary.failed > 0) console.warn('ready push incomplete:', JSON.stringify(summary));
      }
    } catch (error) {
      console.warn('ready push error:', error && error.message);
    }
  }

  if (updated && updated.status === 'collected') {
    try { await db.deletePushSubscriptionsForOrder(c.env, updated.id); } catch {}
  }

  const ok = updated && updated.status === 'collected' ? 'collected' : 'advanced';
  return c.redirect(`/staff/${shop.slug}?ok=${ok}`, 302);
});

app.post('/staff/:slug/orders/:id/undo', requireShop, async (c) => {
  const shop = c.get('shop');
  const result = await db.undoOrder(c.env, c.req.param('id'), shop.id);
  const query = result.ok ? 'ok=undone' : `err=${result.reason === 'too_late' ? 'undo_late' : 'undo_none'}`;
  return c.redirect(`/staff/${shop.slug}?${query}`, 302);
});

app.post('/staff/:slug/orders/:id/cancel', requireShop, async (c) => {
  const shop = c.get('shop');
  const updated = await db.cancelOrder(c.env, c.req.param('id'), shop.id);
  if (updated && updated.status === 'cancelled') {
    try { await db.deletePushSubscriptionsForOrder(c.env, updated.id); } catch {}
  }
  return c.redirect(`/staff/${shop.slug}?ok=cancelled`, 302);
});

/* ---------- Admin ---------- */

function adminLang(c, body = null) {
  const lang = getLang(c, body);
  const q = c.req.query('lang');
  if (q === 'en' || q === 'ar' || (body && (body.lang === 'en' || body.lang === 'ar'))) {
    setLangCookie(c, lang);
  }
  return lang;
}

const adminMsg = (lang, code) => (code ? views.adminText(lang, code) : null);

app.get('/admin', async (c) => {
  const lang = adminLang(c);
  if (!(await getAdminSession(c))) return c.html(views.adminLoginPage({ lang }));
  const date = db.businessDate();
  const [shops, subscriptions] = await Promise.all([db.listShops(c.env), db.listSubscriptions(c.env)]);
  const subByShop = new Map(subscriptions.map((sub) => [String(sub.shop_id), sub]));
  // Stats load once per admin page view (no polling) to stay inside the free D1 quota.
  const shopsWithStats = await Promise.all(shops.map(async (shop) => ({
    ...shop,
    stats: await db.statsForShop(c.env, shop.id, date),
    subscription: subByShop.get(String(shop.id)) || null
  })));
  const errorCode = String(c.req.query('err') || '');
  const okCode = String(c.req.query('ok') || '');
  const message = adminMsg(lang, okCode);
  const error = adminMsg(lang, errorCode);
  return c.html(views.adminPage(shopsWithStats, baseUrl(c), { message, error, errorCode, okCode, lang }));
});

app.get('/admin/subscriptions', async (c) => {
  const lang = adminLang(c);
  if (!(await getAdminSession(c))) return c.redirect('/admin', 302);
  const [shops, subscriptions] = await Promise.all([db.listShops(c.env), db.listSubscriptions(c.env)]);
  const subByShop = new Map(subscriptions.map((sub) => [String(sub.shop_id), sub]));
  const withSubs = shops.map((shop) => ({ ...shop, subscription: subByShop.get(String(shop.id)) || null }));
  const errorCode = String(c.req.query('err') || '');
  const okCode = String(c.req.query('ok') || '');
  return c.html(views.adminSubscriptionsPage(withSubs, {
    message: adminMsg(lang, okCode),
    error: adminMsg(lang, errorCode),
    errorCode,
    okCode,
    lang
  }));
});

app.get('/admin/settings', async (c) => {
  const lang = adminLang(c);
  if (!(await getAdminSession(c))) return c.redirect('/admin', 302);
  const errorCode = String(c.req.query('err') || '');
  const okCode = String(c.req.query('ok') || '');
  return c.html(views.adminSettingsPage({
    message: adminMsg(lang, okCode),
    error: adminMsg(lang, errorCode),
    errorCode,
    okCode,
    lang
  }));
});

app.post('/admin/login', async (c) => {
  const body = await readBody(c);
  const lang = adminLang(c, body);
  if (!rateLimit(`admin:${clientKey(c)}`, 10, 15 * 60 * 1000)) {
    return c.html(views.adminLoginPage({ error: views.adminText(lang, 'rate'), lang }), 429);
  }
  const okPassword = await db.verifyAdminPassword(c.env, body.password || '');
  if (!okPassword) {
    return c.html(views.adminLoginPage({ error: views.adminText(lang, 'admin'), lang }), 401);
  }
  await setAdminSession(c);
  return c.redirect('/admin', 302);
});

app.post('/admin/logout', (c) => {
  deleteCookie(c, COOKIE_ADMIN, { path: '/' });
  return c.redirect('/admin', 302);
});

app.post('/admin/shops', async (c) => {
  if (!(await getAdminSession(c))) return c.redirect('/admin', 302);
  const body = await readBody(c);
  adminLang(c, body);
  const slug = String(body.slug || '').trim().toLowerCase();
  const form = readShopForm(body);

  if (
    !/^[a-z0-9-]{2,30}$/.test(slug) ||
    !form.nameAr ||
    !/^\d{4,8}$/.test(form.pin) ||
    (form.rawReview && !isHttpUrl(form.rawReview))
  ) {
    return c.redirect('/admin?err=shop', 302);
  }

  try {
    await db.createShop(c.env, {
      slug,
      nameAr: form.nameAr,
      nameEn: form.nameEn || null,
      pin: form.pin,
      eta: form.eta,
      googleReviewUrl: form.googleReviewUrl || null,
      theme: form.theme
    });
  } catch (error) {
    if (error && error.code === 'UNIQUE') return c.redirect('/admin?err=slug', 302);
    console.error(error);
    return c.redirect('/admin?err=server', 302);
  }
  return c.redirect('/admin?ok=shop_created', 302);
});

app.post('/admin/settings/password', async (c) => {
  const body = await readBody(c);
  const lang = adminLang(c, body);
  if (!(await getAdminSession(c))) return c.redirect('/admin', 302);
  if (!rateLimit(`admin_pw:${clientKey(c)}`, 10, 15 * 60 * 1000)) {
    return c.redirect('/admin/settings?err=rate', 302);
  }
  const current = String(body.current_password || '');
  const next = String(body.new_password || '');
  const confirm = String(body.confirm_password || '');
  if (!(await db.verifyAdminPassword(c.env, current))) {
    return c.redirect('/admin/settings?err=password_current', 302);
  }
  if (next.length < 8 || next.length > 200) {
    return c.redirect('/admin/settings?err=password_short', 302);
  }
  if (next !== confirm) {
    return c.redirect('/admin/settings?err=password_match', 302);
  }
  await db.setAdminPassword(c.env, next);
  return c.redirect('/admin/settings?ok=password_changed', 302);
});

app.post('/admin/shops/:slug/subscription', async (c) => {
  const body = await readBody(c);
  adminLang(c, body);
  if (!(await getAdminSession(c))) return c.redirect('/admin', 302);
  const shop = await db.getShopBySlug(c.env, c.req.param('slug'));
  if (!shop) return c.redirect('/admin/subscriptions?err=not_found', 302);
  const plan = String(body.plan || '').trim().slice(0, 60);
  const status = String(body.status || '').trim();
  const feeRaw = String(body.fee_jod == null ? '' : body.fee_jod).trim();
  const fee = feeRaw === '' ? 0 : Number(feeRaw);
  const startedOn = String(body.started_on || '').trim();
  const renewsOn = String(body.renews_on || '').trim();
  const notes = String(body.notes || '').trim().slice(0, 300);
  const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
  if (
    !db.SUBSCRIPTION_STATUSES.includes(status) ||
    !Number.isFinite(fee) || fee < 0 || fee > 100000 ||
    (startedOn && !isDate(startedOn)) ||
    (renewsOn && !isDate(renewsOn))
  ) {
    return c.redirect('/admin/subscriptions?err=subscription', 302);
  }
  await db.setSubscription(c.env, shop.id, {
    plan,
    status,
    fee,
    startedOn: startedOn || null,
    renewsOn: renewsOn || null,
    notes
  });
  return c.redirect('/admin/subscriptions?ok=subscription_updated', 302);
});

app.get('/admin/shops/:id/edit', async (c) => {
  const lang = adminLang(c);
  if (!(await getAdminSession(c))) return c.redirect('/admin', 302);
  const shop = await db.getShopById(c.env, c.req.param('id'));
  if (!shop) return c.html(views.notFoundPage(), 404);
  const message = adminMsg(lang, String(c.req.query('ok') || ''));
  const error = adminMsg(lang, String(c.req.query('err') || ''));
  return c.html(views.adminEditShopPage(shop, { message, error, lang }));
});

app.post('/admin/shops/:id', async (c) => {
  if (!(await getAdminSession(c))) return c.redirect('/admin', 302);
  const existing = await db.getShopById(c.env, c.req.param('id'));
  if (!existing) return c.html(views.notFoundPage(), 404);
  const body = await readBody(c);
  adminLang(c, body);
  const form = readShopForm(body);
  const editUrl = `/admin/shops/${encodeURIComponent(existing.id)}/edit`;

  if (
    !form.nameAr ||
    (form.pin && !/^\d{4,8}$/.test(form.pin)) ||
    (form.rawReview && !isHttpUrl(form.rawReview))
  ) {
    return c.redirect(`${editUrl}?err=shop`, 302);
  }

  try {
    await db.updateShop(c.env, existing.id, {
      nameAr: form.nameAr,
      nameEn: form.nameEn || null,
      pin: form.pin || null,
      eta: form.eta,
      googleReviewUrl: form.googleReviewUrl,
      theme: form.theme
    });
  } catch (error) {
    console.error(error);
    return c.redirect(`${editUrl}?err=server`, 302);
  }
  return c.redirect(`${editUrl}?ok=shop_updated`, 302);
});

app.post('/admin/shops/:id/delete', async (c) => {
  const body = await readBody(c);
  adminLang(c, body);
  if (!(await getAdminSession(c))) return c.redirect('/admin', 302);
  const existing = await db.getShopById(c.env, c.req.param('id'));
  if (!existing) return c.redirect('/admin?err=not_found', 302);
  if (existing.slug === 'holy-smash') return c.redirect('/admin?err=protected', 302);
  try {
    await db.deleteShopCascade(c.env, existing.id);
  } catch (error) {
    console.error(error);
    return c.redirect('/admin?err=server', 302);
  }
  return c.redirect('/admin?ok=shop_deleted', 302);
});

app.get('/admin/shops/:slug/log', async (c) => {
  const lang = adminLang(c);
  if (!(await getAdminSession(c))) return c.redirect('/admin', 302);
  const shop = await db.getShopBySlug(c.env, c.req.param('slug'));
  if (!shop) return c.html(views.notFoundPage(), 404);
  // Backfill any finished days that weren't archived yet (cron normally does this at 04:05 Amman).
  await db.ensureDailyLogs(c.env, shop.id);
  const today = db.businessDate();
  const [live, logs] = await Promise.all([
    db.dailyLogSummary(c.env, shop.id, today),
    db.listDailyLogs(c.env, shop.id, 90)
  ]);
  return c.html(views.adminDailyLogPage(shop, logs, { today, live, lang }));
});

app.get('/admin/shops/:slug/log/:date', async (c) => {
  const lang = adminLang(c);
  if (!(await getAdminSession(c))) return c.redirect('/admin', 302);
  const shop = await db.getShopBySlug(c.env, c.req.param('slug'));
  if (!shop) return c.html(views.notFoundPage(), 404);
  const date = String(c.req.param('date') || '');
  const logPath = `/admin/shops/${encodeURIComponent(shop.slug)}/log`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    return c.html(views.notFoundPage(), 404);
  }
  const today = db.businessDate();
  if (date > today) return c.redirect(logPath, 302);
  if (date < today) await db.ensureDailyLogs(c.env, shop.id);
  const [summary, orders] = await Promise.all([
    db.dailyLogSummary(c.env, shop.id, date),
    db.listOrdersForDate(c.env, shop.id, date)
  ]);
  return c.html(views.adminDailyLogDetailPage(shop, date, summary, orders, { lang }));
});

app.get('/admin/qr/:slug', async (c) => {
  if (!(await getAdminSession(c))) return c.redirect('/admin', 302);
  const shop = await db.getShopBySlug(c.env, c.req.param('slug'));
  if (!shop) return c.text('Not found', 404);
  const headers = {
    'Content-Type': 'image/svg+xml',
    'Cache-Control': 'private, max-age=60'
  };
  if (c.req.query('download') === '1') {
    headers['Content-Disposition'] = `attachment; filename="dorakqr-${shop.slug}.svg"`;
  }
  return c.body(qrSvgFor(c, shop), 200, headers);
});

/* ---------- Stand / home / health ---------- */

app.get('/stand/:slug', async (c) => {
  const shop = await db.getShopBySlug(c.env, c.req.param('slug'));
  if (!shop) return c.html(views.notFoundPage(), 404);
  return c.html(views.standPage(shop, qrSvgFor(c, shop)));
});

app.get('/index.html', (c) => c.redirect('/', 301));

app.get('/favicon.ico', (c) => c.redirect('/icons/icon-192.png', 302));

app.get('/', (c) => c.html(views.homePage()));

app.get('/health', (c) => c.json({ ok: true, at: db.nowIso(), db: 'd1', runtime: 'cloudflare-workers' }));

/* ---------- Daily archive (cron at 04:05 Amman = 01:05 UTC) ---------- */

async function runDailyArchive(env) {
  await db.ensurePilotShop(env);
  return db.ensureDailyLogs(env);
}

export default {
  fetch: (request, env, executionCtx) => app.fetch(request, env, executionCtx),
  async scheduled(event, env, executionCtx) {
    executionCtx.waitUntil(
      runDailyArchive(env).catch((error) => console.error('daily archive failed:', error && error.message))
    );
  }
};
