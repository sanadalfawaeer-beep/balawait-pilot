'use strict';

/**
 * Black-box smoke test for the pilot app (v0.3: POS-confirmed tracking, notifications, ETA, rating).
 * Start the server first (npm start), then run: npm run smoke
 * Creates a temporary shop and orders, checks the full flow, then deletes them.
 */

const { db } = require('./db');

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'balawait-admin';

let checks = 0;
let failures = 0;

function ok(condition, label, extra = '') {
  checks += 1;
  if (condition) {
    console.log(`PASS  ${label}`);
  } else {
    failures += 1;
    console.error(`FAIL  ${label}${extra ? ` — ${extra}` : ''}`);
  }
}

class Client {
  constructor() {
    this.cookies = new Map();
  }

  async request(pathname, { method = 'GET', form = null, headers = {} } = {}) {
    const h = { ...headers };
    if (this.cookies.size) {
      h.cookie = [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; ');
    }
    let body;
    if (form) {
      const params = new URLSearchParams();
      if (form instanceof URLSearchParams) {
        form.forEach((value, key) => params.append(key, value));
      } else if (Array.isArray(form)) {
        form.forEach(([key, value]) => params.append(key, value));
      } else {
        Object.entries(form).forEach(([key, value]) => {
          if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
          else params.append(key, value);
        });
      }
      h['content-type'] = 'application/x-www-form-urlencoded';
      body = params.toString();
    }
    const response = await fetch(`${BASE}${pathname}`, { method, headers: h, body, redirect: 'manual' });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0];
      const [key, ...rest] = pair.split('=');
      this.cookies.set(key, rest.join('='));
    }
    return response;
  }

  async json(pathname, { method = 'GET', payload = null, headers = {} } = {}) {
    const h = { Accept: 'application/json', ...headers };
    if (this.cookies.size) {
      h.cookie = [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; ');
    }
    let body;
    if (payload) {
      h['content-type'] = 'application/json';
      body = JSON.stringify(payload);
    }
    const response = await fetch(`${BASE}${pathname}`, { method, headers: h, body, redirect: 'manual' });
    let data = null;
    try {
      data = await response.json();
    } catch {}
    return { response, data };
  }
}

async function getJson(pathname, headers = {}) {
  const response = await fetch(`${BASE}${pathname}`, { cache: 'no-store', headers });
  let data = null;
  try {
    data = await response.json();
  } catch {}
  return { response, data };
}

const getOrder = (id) => db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(id));
const eventCount = (orderId, type) =>
  Number(db.prepare('SELECT COUNT(*) AS n FROM events WHERE order_id = ? AND type = ?').get(Number(orderId), type).n);

(async () => {
  const stamp = Date.now().toString(36);
  const slug = `smoke-${stamp}`;
  const pin = '9876';
  const reviewUrl = 'https://g.page/r/smoke-test-review/review';
  let shop = null;

  try {
    const health = await getJson('/health');
    ok(health.response.ok && health.data && health.data.ok === true, 'health endpoint');

    /* ---------- Admin & shop ---------- */

    const admin = new Client();
    const adminPage0 = await admin.request('/admin');
    ok(adminPage0.status === 200 && (await adminPage0.text()).includes('Log in'), 'admin login page');

    const badLogin = await admin.request('/admin/login', { method: 'POST', form: { password: 'wrong' } });
    ok(badLogin.status === 401, 'admin rejects wrong password');

    const login = await admin.request('/admin/login', { method: 'POST', form: { password: ADMIN_PASSWORD } });
    ok(login.status === 302 && login.headers.get('location') === '/admin', 'admin login');

    const badReview = await admin.request('/admin/shops', {
      method: 'POST',
      form: { name_ar: 'رابط غلط', slug: `${slug}-bad`, pin, eta: '7', google_review_url: 'javascript:alert(1)' }
    });
    ok(badReview.status === 302 && (badReview.headers.get('location') || '').includes('err=shop'), 'invalid Google review URL rejected');

    const createShop = await admin.request('/admin/shops', {
      method: 'POST',
      form: {
        name_ar: 'مطعم اختبار',
        name_en: 'Smoke Burger',
        slug,
        pin,
        eta: '9',
        google_review_url: reviewUrl
      }
    });
    ok(createShop.status === 302 && createShop.headers.get('location') === '/admin?ok=shop_created', 'create shop with review URL');

    shop = db.prepare('SELECT * FROM shops WHERE slug = ?').get(slug);
    ok(Boolean(shop), 'shop exists in database');
    ok(shop && shop.default_eta_min === 9 && shop.google_review_url === reviewUrl, 'ETA and Google review URL saved');

    const adminHtml = await (await admin.request('/admin')).text();
    ok(adminHtml.includes(slug) && adminHtml.includes('Google review ✓'), 'admin lists shop with review link');

    const qr = await admin.request(`/admin/qr/${slug}`);
    const qrBody = await qr.text();
    ok(qr.status === 200 && (qr.headers.get('content-type') || '').includes('image/svg+xml') && qrBody.startsWith('<svg'), 'QR route returns SVG');

    const duplicate = await admin.request('/admin/shops', {
      method: 'POST',
      form: { name_ar: 'مكرر', slug, pin, eta: '5' }
    });
    ok(duplicate.status === 302 && (duplicate.headers.get('location') || '').includes('err=slug'), 'duplicate slug rejected');

    const editShop = await admin.request(`/admin/shops/${shop.id}`, {
      method: 'POST',
      form: {
        name_ar: 'مطعم اختبار',
        name_en: 'Smoke Burger',
        pin: '',
        eta: '9',
        google_review_url: `${reviewUrl}?updated=1`
      }
    });
    ok(editShop.status === 302 && (editShop.headers.get('location') || '').includes('ok=shop_updated'), 'admin edits shop');
    shop = db.prepare('SELECT * FROM shops WHERE slug = ?').get(slug);
    ok(shop.google_review_url === `${reviewUrl}?updated=1`, 'edited review URL persisted');
    ok(shop.pin_hash && shop.pin_hash.includes(':'), 'blank PIN keeps existing hash');
    const finalReviewUrl = shop.google_review_url;

    /* ---------- Staff auth & board ---------- */

    const staff = new Client();
    const staffLoginHtml = await (await staff.request(`/staff/${slug}`)).text();
    ok(staffLoginHtml.includes('دخول الموظفين'), 'staff board is PIN protected');

    const unauthBoard = await getJson(`/api/staff/${slug}/board`);
    ok(unauthBoard.response.status === 401, 'board API requires staff session');

    const wrongPin = await staff.request(`/staff/${slug}/login`, { method: 'POST', form: { pin: '0000' } });
    ok(wrongPin.status === 401, 'staff rejects wrong PIN');

    const staffLogin = await staff.request(`/staff/${slug}/login`, { method: 'POST', form: { pin } });
    ok(staffLogin.status === 302 && staffLogin.headers.get('location') === `/staff/${slug}`, 'staff login');

    const boardHtml = await (await staff.request(`/staff/${slug}`)).text();
    ok(boardHtml.includes('الطلبات تظهر لحالها'), 'staff board explains auto-tracking');
    ok(!boardHtml.includes('newOrderDialog') && !boardHtml.includes('name="item"'), 'staff board has no seller order creation or items');
    ok(!boardHtml.includes('order summary') && !boardHtml.includes('ملخص الطلب'), 'staff board has no order summary');
    ok(boardHtml.includes('id="staffSoundBtn"') && boardHtml.includes('id="col-preparing"'), 'staff board has sound toggle and columns');

    const cookieHeader = { cookie: [...staff.cookies].map(([k, v]) => `${k}=${v}`).join('; ') };

    /* ---------- Customer lookup creates tracking order ---------- */

    const customer = new Client();
    const lookupPage = await customer.request(`/s/${slug}`);
    const lookupHtml = await lookupPage.text();
    ok(lookupPage.status === 200 && lookupHtml.includes('تابع طلبك'), 'customer lookup page');
    ok(lookupHtml.includes(`/s/${slug}/manifest.webmanifest`), 'customer page links per-shop manifest');

    const manifest = await getJson(`/s/${slug}/manifest.webmanifest`);
    ok(manifest.response.status === 200 && manifest.data.start_url === `/s/${slug}`, 'customer manifest start URL');

    const lookup5 = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '5' } });
    const lookup5Html = await lookup5.text();
    ok(lookup5.status === 200 && lookup5Html.includes('id="notifyStep"'), 'lookup renders notification confirmation screen');
    ok(lookup5Html.includes('فعّل التنبيهات') && lookup5Html.includes('id="notifyBtn"') && lookup5Html.includes('id="skipNotifyBtn"'), 'notify screen asks to confirm notifications');
    ok(lookup5Html.includes('id="orderStatus"') && lookup5Html.includes('statusMount'), 'notify screen embeds hidden status card');
    ok(!lookup5Html.includes('هذا طلبك؟') && !lookup5Html.includes('confirmForm'), 'old order-confirmation screen is gone');

    let order = db.prepare('SELECT * FROM orders WHERE shop_id = ? ORDER BY id DESC LIMIT 1').get(shop.id);
    ok(Boolean(order) && order.display_number === 5, 'tracking order created for entered number');
    ok(order.status === 'preparing', 'tracking order starts as preparing');
    ok(!Object.prototype.hasOwnProperty.call(order, 'items_text'), 'clean schema has no order summary column');
    ok(order.eta_min === 9, 'tracking order uses shop default ETA');

    const lookup5Again = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '5' } });
    ok(lookup5Again.status === 200 && (await lookup5Again.text()).includes('id="notifyBtn"'), 'second lookup reuses the same tracking order');
    const count5 = db.prepare('SELECT COUNT(*) AS n FROM orders WHERE shop_id = ? AND display_number = 5').get(shop.id).n;
    ok(count5 === 1, 'no duplicate order on repeated lookup');

    const statusPage = await fetch(`${BASE}/o/${order.token}`);
    const statusHtml = await statusPage.text();
    ok(statusPage.status === 200 && statusHtml.includes('data-status="preparing"'), 'status page loads');
    ok(statusHtml.includes('id="ratingPanel"') && statusHtml.includes('class="stars"') && statusHtml.includes('data-review-url'), 'status page includes rating panel and Google URL');
    ok(statusHtml.includes('data-eta-value') && statusHtml.includes('data-ready-at'), 'status page includes ETA display');
    ok(!statusHtml.includes('هذا طلبك؟') && !statusHtml.includes('order-items'), 'status page has no order summary');

    let statusApi = await getJson(`/api/orders/${order.token}`);
    ok(statusApi.response.status === 200 && statusApi.data.status === 'preparing', 'status API reports preparing order');
    ok(statusApi.data.etaMin === 9 && statusApi.data.rating === null && statusApi.data.googleReviewUrl === finalReviewUrl, 'status API returns ETA, rating=null, review URL');
    ok(statusApi.data.readyAt && Number.isFinite(Date.parse(statusApi.data.readyAt)), 'status API returns readyAt timestamp');

    let boardApi = await getJson(`/api/staff/${slug}/board`, cookieHeader);
    ok(boardApi.data.counts.preparing === 1 && boardApi.data.counts.ready === 0, 'board API counts preparing order');
    ok(boardApi.data.sections.preparing.includes(`data-order-id="${order.id}"`), 'board preparing section renders order');
    ok(boardApi.data.sections.stats.includes('جاهز الآن') && boardApi.data.sections.stats.includes('مسحات QR'), 'stats show ready-now and QR scans');
    ok(!boardApi.data.sections.preparing.includes('order-items'), 'board card has no order summary');

    /* ---------- Push endpoints ---------- */

    const pushKey = await getJson('/api/push/key');
    ok(pushKey.response.status === 200 && typeof pushKey.data.publicKey === 'string' && pushKey.data.publicKey.length > 40, 'push public key endpoint');
    const sw = await fetch(`${BASE}/sw.js`);
    const swText = await sw.text();
    ok(sw.status === 200 && swText.includes("addEventListener('push'") && swText.includes('showNotification'), 'service worker served');

    /* ---------- Invalid lookup numbers ---------- */

    const badLookup1 = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: 'abc' } });
    const badLookup2 = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '0' } });
    const badLookup3 = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '10000' } });
    ok(badLookup1.status === 400 && badLookup2.status === 400 && badLookup3.status === 400, 'invalid order numbers rejected');

    /* ---------- Staff advances → ready ---------- */

    const advReady = await staff.request(`/staff/${slug}/orders/${order.id}/advance`, { method: 'POST' });
    ok(advReady.status === 302 && (advReady.headers.get('location') || '').includes('ok=advanced'), 'advance tracking order to ready');
    statusApi = await getJson(`/api/orders/${order.token}`);
    ok(statusApi.data.status === 'ready', 'status API reports ready');

    boardApi = await getJson(`/api/staff/${slug}/board`, cookieHeader);
    ok(boardApi.data.counts.preparing === 0 && boardApi.data.counts.ready === 1, 'board API moves order to ready');

    const subBadToken = await customer.json('/api/push/subscribe', {
      method: 'POST',
      payload: { token: 'nope', subscription: { endpoint: 'https://example.com/push/x', keys: { p256dh: 'a', auth: 'b' } } }
    });
    ok(subBadToken.response.status === 404, 'push subscribe rejects unknown token');

    const subBadEndpoint = await customer.json('/api/push/subscribe', {
      method: 'POST',
      payload: { token: order.token, subscription: { endpoint: 'http://insecure.example/x', keys: { p256dh: 'a', auth: 'b' } } }
    });
    ok(subBadEndpoint.response.status === 400, 'push subscribe rejects non-https endpoint');

    const subOk = await customer.json('/api/push/subscribe', {
      method: 'POST',
      payload: {
        token: order.token,
        subscription: {
          endpoint: `https://push.example.invalid/${stamp}`,
          keys: { p256dh: 'BExampleKey', auth: 'exampleAuth' }
        }
      }
    });
    ok(subOk.response.status === 200 && subOk.data.ok === true, 'push subscribe stores a valid-shaped subscription');
    const subCount = db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE order_id = ?').get(order.id).n;
    ok(subCount === 1, 'push subscription row saved');

    /* ---------- Undo, ready again, collect, cleanup subscriptions ---------- */

    const undo = await staff.request(`/staff/${slug}/orders/${order.id}/undo`, { method: 'POST' });
    ok(undo.status === 302 && (undo.headers.get('location') || '').includes('ok=undone'), 'undo within 30 seconds');
    statusApi = await getJson(`/api/orders/${order.token}`);
    ok(statusApi.data.status === 'preparing', 'undo moves order back to preparing');

    await staff.request(`/staff/${slug}/orders/${order.id}/advance`, { method: 'POST' });
    const collect = await staff.request(`/staff/${slug}/orders/${order.id}/advance`, { method: 'POST' });
    ok(collect.status === 302 && (collect.headers.get('location') || '').includes('ok=collected'), 'mark order collected');
    statusApi = await getJson(`/api/orders/${order.token}`);
    ok(statusApi.data.status === 'collected', 'status API reports collected');
    const subAfterCollect = db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE order_id = ?').get(order.id).n;
    ok(subAfterCollect === 0, 'push subscriptions removed on collection');

    /* ---------- Rating → Google redirect ---------- */

    const badRate1 = await customer.json(`/api/orders/${order.token}/rate`, { method: 'POST', payload: { rating: 0 } });
    const badRate2 = await customer.json(`/api/orders/${order.token}/rate`, { method: 'POST', payload: { rating: 6 } });
    const badRate3 = await customer.json(`/api/orders/${order.token}/rate`, { method: 'POST', payload: { rating: 'five' } });
    ok(badRate1.response.status === 400 && badRate2.response.status === 400 && badRate3.response.status === 400, 'invalid ratings rejected');

    const rate = await customer.json(`/api/orders/${order.token}/rate`, { method: 'POST', payload: { rating: 5 } });
    ok(rate.response.status === 200 && rate.data.ok === true && rate.data.rating === 5, 'rating endpoint accepts 1–5');
    ok(rate.data.redirectUrl === finalReviewUrl, 'rating response returns shop Google review URL');
    order = getOrder(order.id);
    ok(order.rating === 5 && Boolean(order.rated_at), 'rating stored on order');
    ok(eventCount(order.id, 'rating_submitted') === 1, 'rating_submitted event written');

    const collectedHtml = await (await fetch(`${BASE}/o/${order.token}`)).text();
    ok(collectedHtml.includes('is-collected') && collectedHtml.includes('data-rating="5"'), 'collected status page shows rating state');
    ok(collectedHtml.includes('كيف كانت تجربتك؟') && collectedHtml.includes('data-review-url'), 'rating screen asks for rating and holds Google URL');
    ok(!collectedHtml.includes('order-items') && !collectedHtml.includes('order-summary'), 'rating screen has no order summary');

    /* ---------- Cancelled tracking order ---------- */

    const lookup6 = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '6' } });
    ok(lookup6.status === 200 && (await lookup6.text()).includes('id="notifyStep"'), 'second customer lookup creates new tracking order');
    const order6 = db.prepare('SELECT * FROM orders WHERE shop_id = ? AND display_number = 6').get(shop.id);
    await staff.request(`/staff/${slug}/orders/${order6.id}/cancel`, { method: 'POST' });
    statusApi = await getJson(`/api/orders/${order6.token}`);
    ok(statusApi.data.status === 'cancelled', 'cancelled tracking order status API');
    const lookup6Again = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '6' } });
    const lookup6AgainHtml = await lookup6Again.text();
    ok(lookup6Again.status === 409 && lookup6AgainHtml.includes('هذا الطلب ملغي'), 'cancelled order lookup shows cancelled message');
    const cancelledHtml = await (await fetch(`${BASE}/o/${order6.token}`)).text();
    ok(cancelledHtml.includes('is-cancelled') && cancelledHtml.includes('تم إلغاء الطلب'), 'cancelled status page');

    /* ---------- Collected lookup redirects to final page ---------- */

    const lookup5After = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '5' } });
    ok(lookup5After.status === 302 && lookup5After.headers.get('location') === `/o/${order.token}`, 'collected number redirects to final status page');

    /* ---------- Per-shop customer theme (Holy Smash) ---------- */

    const themeEdit = await admin.request(`/admin/shops/${shop.id}`, {
      method: 'POST',
      form: {
        name_ar: 'مطعم اختبار',
        name_en: 'Smoke Burger',
        pin: '',
        eta: '9',
        google_review_url: finalReviewUrl,
        theme: 'holysmash'
      }
    });
    ok(themeEdit.status === 302 && (themeEdit.headers.get('location') || '').includes('ok=shop_updated'), 'admin sets Holy Smash theme');
    const themedShop = db.prepare('SELECT * FROM shops WHERE id = ?').get(shop.id);
    ok(themedShop.theme === 'holysmash', 'theme saved on shop');
    const themedLookup = await (await customer.request(`/s/${slug}`)).text();
    ok(themedLookup.includes('theme-holysmash') && themedLookup.includes('/brands/holy-smash/logo-red.png'), 'customer page uses Holy Smash theme and logo');
    ok(themedLookup.includes('Powered by BalaWait') && !themedLookup.includes('class="brand"'), 'Holy Smash customer page hides BalaWait brand');
    const themedManifest = await getJson(`/s/${slug}/manifest.webmanifest`);
    ok(themedManifest.data.theme_color === '#9D2235' && themedManifest.data.icons[0].src === '/brands/holy-smash/icon-192.png', 'Holy Smash manifest uses red theme and icons');
    const themedStaffBoard = await (await staff.request(`/staff/${slug}`)).text();
    ok(themedStaffBoard.includes('theme-holysmash') && themedStaffBoard.includes('/brands/holy-smash/logo-red.png'), 'staff board adopts the shop theme and logo');
    ok(themedStaffBoard.includes('Powered by BalaWait') && !themedStaffBoard.includes('class="brand"'), 'staff board keeps BalaWait only as a small footer credit');
    const themedStaffManifest = await getJson(`/staff/${slug}/manifest.webmanifest`);
    ok(themedStaffManifest.data.theme_color === '#9D2235' && themedStaffManifest.data.short_name === 'Holy Smash', 'staff manifest uses the shop theme');

    const chooserHtml = await (await admin.request('/staff')).text();
    ok(chooserHtml.includes('اختر المحل') && chooserHtml.includes(`/staff/${slug}`) && chooserHtml.includes('/staff/holy-smash'), 'staff chooser lists every shop');
  } catch (error) {
    failures += 1;
    console.error('FAIL  unexpected error');
    console.error(error);
  } finally {
    if (shop) {
      const fresh = db.prepare('SELECT * FROM shops WHERE id = ?').get(shop.id);
      if (fresh) {
        db.prepare('DELETE FROM events WHERE shop_id = ?').run(fresh.id);
        db.prepare('DELETE FROM push_subscriptions WHERE shop_id = ?').run(fresh.id);
        db.prepare('DELETE FROM orders WHERE shop_id = ?').run(fresh.id);
        db.prepare('DELETE FROM shops WHERE id = ?').run(fresh.id);
        console.log(`Cleaned up ${fresh.slug}`);
      }
    }
    console.log(`\n${checks - failures}/${checks} checks passed`);
    if (failures) process.exitCode = 1;
  }
})();
