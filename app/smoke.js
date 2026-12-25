'use strict';

/**
 * Black-box smoke test for the pilot app (Firestore backend).
 * Start the server first (npm start), then run: npm run smoke
 * Creates a temporary shop and orders, checks the full flow, then deletes everything.
 */

process.env.SHOP_CACHE_TTL_MS = process.env.SHOP_CACHE_TTL_MS || '0';
const store = require('./db');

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

async function follow(client, response, max = 4) {
  let current = response;
  for (let i = 0; i < max && current.status >= 300 && current.status < 400; i += 1) {
    const location = current.headers.get('location');
    if (!location) break;
    current = await client.request(location);
  }
  return current;
}

(async () => {
  const stamp = Date.now().toString(36);
  const slug = `smoke-${stamp}`;
  const pin = '9876';
  const reviewUrl = 'https://g.page/r/smoke-test-review/review';
  let shop = null;
  const today = store.businessDate();

  try {
    const health = await getJson('/health');
    ok(health.response.ok && health.data && health.data.ok === true && health.data.db === 'firestore', 'health endpoint (Firestore)');

    const pilotShop = await store.getShopBySlug('holy-smash');
    const expectedMapsUrl = 'https://www.google.com/maps/place/Holy+smash+burger/@31.9738477,35.8410213,17z/data=!3m1!4b1!4m6!3m5!1s0x151ca1e85b23bd41:0x6dbff9829ad3edf9!8m2!3d31.9738477!4d35.8410213!16s%2Fg%2F11z9b0px7h?entry=ttu&g_ep=EgoyMDI2MTIxNi4wIKXMDSoASAFQAw%3D%3D';
    ok(Boolean(pilotShop) && pilotShop.google_review_url === expectedMapsUrl, 'Holy Smash uses the canonical Google Maps place URL');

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

    shop = await store.getShopBySlug(slug);
    ok(Boolean(shop), 'shop exists in Firestore');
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
    shop = await store.getShopBySlug(slug);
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

    /* ---------- English staff UI ---------- */

    const staffEn = new Client();
    const switchEnStaff = await staffEn.request(`/lang/en?next=${encodeURIComponent('/staff')}`);
    const chooserEnHtml = await (await staffEn.request('/staff')).text();
    ok(switchEnStaff.status === 302 && chooserEnHtml.includes('<html lang="en" dir="ltr">') && chooserEnHtml.includes('Choose a shop') && chooserEnHtml.includes('Holy Smash Burger') && chooserEnHtml.includes('/staff/holy-smash'), 'staff chooser supports English');

    const loginEnHtml = await (await staffEn.request(`/staff/${slug}`)).text();
    ok(loginEnHtml.includes('Staff login') && loginEnHtml.includes('Enter the shop PIN.') && loginEnHtml.includes('class="lang-toggle"'), 'English staff login page with language toggle');

    const wrongPinEn = await staffEn.request(`/staff/${slug}/login`, { method: 'POST', form: { pin: '0000' } });
    ok(wrongPinEn.status === 401 && (await wrongPinEn.text()).includes('Wrong PIN. Try again.'), 'English staff login error is localized');

    const loginEn = await staffEn.request(`/staff/${slug}/login`, { method: 'POST', form: { pin } });
    const boardEnHtml = await (await staffEn.request(`/staff/${slug}`)).text();
    ok(loginEn.status === 302 && boardEnHtml.includes('<html lang="en" dir="ltr">') && boardEnHtml.includes('Orders appear automatically') && boardEnHtml.includes('Orders today') && boardEnHtml.includes('Sound alert') && boardEnHtml.includes('Log out') && boardEnHtml.includes('lang-toggle--header'), 'English staff board renders with language toggle');
    ok(boardEnHtml.includes('app-top--staff') && !boardEnHtml.includes('الطلبات تظهر لحالها'), 'English staff board uses the staff header hook with no Arabic leftovers');
    const cookieHeaderEn = { cookie: [...staffEn.cookies].map(([k, v]) => `${k}=${v}`).join('; ') };

    /* ---------- Customer lookup creates tracking order ---------- */

    const customer = new Client();
    const lookupPage = await customer.request(`/s/${slug}`);
    const lookupHtml = await lookupPage.text();
    ok(lookupPage.status === 200 && lookupHtml.includes('تابع طلبك'), 'customer lookup page');
    ok(lookupHtml.includes('class="lang-toggle"') && lookupHtml.includes(`/lang/en?next=${encodeURIComponent(`/s/${slug}`)}`), 'lookup page has English language toggle');
    ok(lookupHtml.includes(`/s/${slug}/manifest.webmanifest`), 'customer page links per-shop manifest');

    const manifest = await getJson(`/s/${slug}/manifest.webmanifest`);
    ok(manifest.response.status === 200 && manifest.data.start_url === `/s/${slug}`, 'customer manifest start URL');

    const lookup5Post = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '5' } });
    let order = await store.lookupOrder(shop.id, today, 5);
    ok(lookup5Post.status === 303 && Boolean(order) && lookup5Post.headers.get('location') === `/o/${order.token}?step=notify`, 'lookup POST redirects to a refresh-safe notify URL');
    const lookup5 = await follow(customer, lookup5Post);
    const lookup5Html = await lookup5.text();
    ok(lookup5.status === 200 && lookup5Html.includes('id="notifyStep"'), 'lookup renders notification confirmation screen');
    ok(lookup5Html.includes('اسمح لنا ننبّهك') && lookup5Html.includes('اسمح بالصوت والاهتزاز') && lookup5Html.includes('id="notifyBtn"') && !lookup5Html.includes('skipNotifyBtn') && !lookup5Html.includes('بدون تنبيه'), 'notify screen asks permission for sound/vibration alerts without a skip button');
    ok(lookup5Html.includes('id="notifyBtn" disabled') && lookup5Html.includes('data-notify-tip'), 'notify button waits for JS so an early tap cannot skip push setup');
    ok(lookup5Html.includes('id="orderStatus"') && lookup5Html.includes('statusMount'), 'notify screen embeds hidden status card');
    ok(!lookup5Html.includes('هذا طلبك؟') && !lookup5Html.includes('confirmForm'), 'old order-confirmation screen is gone');
    const lookup5Reload = await customer.request(lookup5Post.headers.get('location'));
    const lookup5ReloadHtml = await lookup5Reload.text();
    ok(lookup5Reload.status === 200 && lookup5ReloadHtml.includes('id="notifyStep"') && lookup5ReloadHtml.includes('اسمح بالصوت والاهتزاز'), 'refreshing the notify URL keeps the customer on the notify step');

    ok(Boolean(order) && order.display_number === 5, 'tracking order created for entered number');
    ok(order.status === 'preparing', 'tracking order starts as preparing');
    ok(order.lang === 'ar', 'tracking order stores the customer language');
    ok(!Object.prototype.hasOwnProperty.call(order, 'items_text'), 'no order summary field on order');
    ok(order.eta_min === 9, 'tracking order uses shop default ETA');

    const lookup5Again = await follow(customer, await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '5' } }));
    ok(lookup5Again.status === 200 && (await lookup5Again.text()).includes('id="notifyBtn"'), 'second lookup reuses the same tracking order');
    const ordersWith5 = (await store.listOrdersForDate(shop.id, today)).filter((o) => o.display_number === 5).length;
    ok(ordersWith5 === 1, 'no duplicate order on repeated lookup');

    const statusPage = await fetch(`${BASE}/o/${order.token}`);
    const statusHtml = await statusPage.text();
    ok(statusPage.status === 200 && statusHtml.includes('data-status="preparing"'), 'status page loads');
    ok(statusHtml.includes('id="ratingPanel"') && statusHtml.includes('class="stars"') && statusHtml.includes('data-review-url'), 'status page includes rating panel and Google URL');
    ok(statusHtml.includes('class="rating-order"') && statusHtml.includes('طلب <bdi dir="ltr">#5</bdi>'), 'rating screen shows the order number');
    ok(statusHtml.includes('id="replayAlertBtn"') && statusHtml.includes('id="stopAlertBtn"'), 'ready screen includes ring-again and stop-sound controls');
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
    ok(boardApi.data.sections.stats.includes('1'), 'stats include tracked scan count');
    ok(!boardApi.data.sections.preparing.includes('order-items'), 'board card has no order summary');
    ok(boardApi.data.unchanged === false && Number.isFinite(boardApi.data.version), 'board API returns a version for cheap polling');
    ok(boardHtml.includes('data-board-version="'), 'staff page embeds the initial board version');
    const boardSince = await getJson(`/api/staff/${slug}/board?since=${boardApi.data.version}`, cookieHeader);
    ok(boardSince.data.ok === true && boardSince.data.unchanged === true && boardSince.data.version === boardApi.data.version && !('sections' in boardSince.data), 'unchanged board poll returns lightweight response without order reads');

    const boardEnApi = await getJson(`/api/staff/${slug}/board`, cookieHeaderEn);
    ok(boardEnApi.data.counts.preparing === 1 && boardEnApi.data.sections.preparing.includes(`data-order-id="${order.id}"`) && boardEnApi.data.sections.preparing.includes('Mark ready') && boardEnApi.data.sections.preparing.includes('Cancel'), 'English board API renders localized order cards');
    ok(boardEnApi.data.sections.stats.includes('Orders today') && boardEnApi.data.sections.stats.includes('QR scans'), 'English board API renders localized stats');
    ok(boardEnApi.data.sections.preparing.includes('ETA 9 min'), 'English order card shows localized ETA');

    /* ---------- Push endpoints ---------- */

    const pushKey = await getJson('/api/push/key');
    ok(pushKey.response.status === 200 && typeof pushKey.data.publicKey === 'string' && pushKey.data.publicKey.length > 40, 'push public key endpoint');
    ok((await store.getSetting('vapid_keys')) !== null, 'VAPID keys persisted in settings');
    const sw = await fetch(`${BASE}/sw.js`);
    const swText = await sw.text();
    ok(sw.status === 200 && swText.includes("addEventListener('push'") && swText.includes('showNotification') && swText.includes('data.icon') && swText.includes('vibrate'), 'service worker served with icon and vibration options');
    const appJsText = await (await fetch(`${BASE}/app.js`)).text();
    ok(appJsText.includes('createLoudBus') && appJsText.includes('playCustomerChime') && appJsText.includes('primeAlerts') && appJsText.includes('setupPush') && appJsText.includes('applyPushResult') && !appJsText.includes('requestNotifications') && !appJsText.includes('Home Screen') && !appJsText.includes('الشاشة الرئيسية') && appJsText.includes('STAFF_POLL_VISIBLE_MS = 4000') && appJsText.includes('CUSTOMER_POLL_VISIBLE_MS = 8000') && appJsText.includes('CUSTOMER_POLL_PUSH_MS = 14000') && appJsText.includes('STAFF_POLL_STEPS_MS = [4000, 7000, 10000]') && appJsText.includes('eta_overdue') && appJsText.includes('ready_around'), 'client alerts use the boosted chime, non-blocking push setup, no Home Screen tip, request-budget polling, and overdue ETA copy');

    /* ---------- Invalid lookup numbers ---------- */

    const badLookup1 = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: 'abc' } });
    const badLookup2 = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '0' } });
    const badLookup3 = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '10000' } });
    ok([badLookup1, badLookup2, badLookup3].every((r) => r.status === 303 && (r.headers.get('location') || '').endsWith('?err=invalid')), 'invalid order numbers redirect back with a validation error');
    const badLookupPage = await follow(customer, badLookup1);
    const badLookupText = await badLookupPage.text();
    ok(badLookupPage.status === 200 && badLookupText.includes('أدخل رقم طلب صحيح') && badLookupText.includes('تابع طلبك'), 'invalid lookup error renders on a refresh-safe GET page');

    /* ---------- Staff advances → ready ---------- */

    const advReady = await staff.request(`/staff/${slug}/orders/${order.id}/advance`, { method: 'POST' });
    ok(advReady.status === 302 && (advReady.headers.get('location') || '').includes('ok=advanced'), 'advance tracking order to ready');
    const readyRefreshHtml = await (await fetch(`${BASE}/o/${order.token}?step=notify`)).text();
    ok(readyRefreshHtml.includes('class="status-card is-ready') && !readyRefreshHtml.includes('id="notifyStep"'), 'refreshing the notify URL after ready shows the ready page');
    statusApi = await getJson(`/api/orders/${order.token}`);
    ok(statusApi.data.status === 'ready', 'status API reports ready');

    const boardAfterChange = await getJson(`/api/staff/${slug}/board?since=${boardApi.data.version}`, cookieHeader);
    ok(boardAfterChange.data.unchanged === false && boardAfterChange.data.version !== boardApi.data.version && boardAfterChange.data.counts.ready === 1, 'board version bump returns fresh sections on the next poll');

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
    ok((await store.listPushSubscriptions(order.id)).length === 1, 'push subscription row saved');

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
    ok((await store.listPushSubscriptions(order.id)).length === 0, 'push subscriptions removed on collection');

    const enDoneHtml = await (await staffEn.request(`/staff/${slug}?ok=collected`)).text();
    ok(enDoneHtml.includes('Order marked collected — the customer rating screen is now showing.') && enDoneHtml.includes('Collected'), 'English staff board shows localized status and action messages');

    /* ---------- Rating → Google redirect ---------- */

    const badRate1 = await customer.json(`/api/orders/${order.token}/rate`, { method: 'POST', payload: { rating: 0 } });
    const badRate2 = await customer.json(`/api/orders/${order.token}/rate`, { method: 'POST', payload: { rating: 6 } });
    const badRate3 = await customer.json(`/api/orders/${order.token}/rate`, { method: 'POST', payload: { rating: 'five' } });
    ok(badRate1.response.status === 400 && badRate2.response.status === 400 && badRate3.response.status === 400, 'invalid ratings rejected');

    const rate = await customer.json(`/api/orders/${order.token}/rate`, { method: 'POST', payload: { rating: 5 } });
    ok(rate.response.status === 200 && rate.data.ok === true && rate.data.rating === 5, 'rating endpoint accepts 1–5');
    ok(rate.data.redirectUrl === finalReviewUrl, 'rating response returns shop Google review URL');
    order = await store.getOrderById(order.id);
    ok(order.rating === 5 && Boolean(order.rated_at), 'rating stored on order');
    ok((await store.countOrderEvents(order.id, 'rating_submitted')) === 1, 'rating_submitted event written');

    const collectedHtml = await (await fetch(`${BASE}/o/${order.token}`)).text();
    ok(collectedHtml.includes('is-collected') && collectedHtml.includes('data-rating="5"'), 'collected status page shows rating state');
    ok(collectedHtml.includes('كيف كانت تجربتك؟') && collectedHtml.includes('data-review-url'), 'rating screen asks for rating and holds Google URL');
    ok(!collectedHtml.includes('order-items') && !collectedHtml.includes('order-summary'), 'rating screen has no order summary');

    /* ---------- Cancelled tracking order ---------- */

    const lookup6Post = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '6' } });
    const lookup6 = await follow(customer, lookup6Post);
    ok(lookup6Post.status === 303 && lookup6.status === 200 && (await lookup6.text()).includes('id="notifyStep"'), 'second customer lookup creates new tracking order');
    const order6 = await store.lookupOrder(shop.id, today, 6);
    await staff.request(`/staff/${slug}/orders/${order6.id}/cancel`, { method: 'POST' });
    statusApi = await getJson(`/api/orders/${order6.token}`);
    ok(statusApi.data.status === 'cancelled', 'cancelled tracking order status API');
    const lookup6AgainPost = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '6' } });
    ok(lookup6AgainPost.status === 303 && (lookup6AgainPost.headers.get('location') || '').endsWith('?err=cancelled'), 'cancelled order lookup redirects with a cancelled error');
    const lookup6Again = await follow(customer, lookup6AgainPost);
    const lookup6AgainHtml = await lookup6Again.text();
    ok(lookup6Again.status === 200 && lookup6AgainHtml.includes('هذا الطلب ملغي'), 'cancelled order lookup shows cancelled message');
    const cancelledHtml = await (await fetch(`${BASE}/o/${order6.token}`)).text();
    ok(cancelledHtml.includes('is-cancelled') && cancelledHtml.includes('تم إلغاء الطلب'), 'cancelled status page');

    /* ---------- Collected lookup redirects to final page ---------- */

    const lookup5After = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '5' } });
    ok(lookup5After.status === 303 && lookup5After.headers.get('location') === `/o/${order.token}`, 'collected number redirects to final status page');

    /* ---------- Overdue ETA state ---------- */

    const overdueCreated = new Date(Date.now() - 12 * 60 * 1000).toISOString();
    const overdueOrder = await store.createTrackingOrder(shop, 8, { createdAt: overdueCreated, eta: 1, lang: 'ar' });
    const overdueHtml = await (await fetch(`${BASE}/o/${overdueOrder.token}`)).text();
    ok(overdueHtml.includes('eta-value is-overdue') && overdueHtml.includes('أكثر من الوقت المتوقع') && overdueHtml.includes('كان المتوقع يجهز حوالي') && !overdueHtml.includes('أقل من دقيقة'), 'overdue orders show a late state instead of under-one-minute');
    const overdueEnHtml = await (await fetch(`${BASE}/o/${overdueOrder.token}?lang=en`)).text();
    ok(overdueEnHtml.includes('Taking longer than expected') && overdueEnHtml.includes('Expected around') && !overdueEnHtml.includes('under 1 min'), 'overdue ETA state is localized in English');

    /* ---------- English / Arabic switch ---------- */

    const badNext = await fetch(`${BASE}/lang/en?next=//evil.example`, { redirect: 'manual' });
    ok(badNext.status === 302 && badNext.headers.get('location') === '/', 'language switch blocks open redirects');

    const english = new Client();
    const switchEn = await english.request(`/lang/en?next=${encodeURIComponent(`/s/${slug}`)}`);
    ok(switchEn.status === 302 && switchEn.headers.get('location') === `/s/${slug}`, 'language switch redirects back');
    const enLookupHtml = await (await english.request(`/s/${slug}`)).text();
    ok(enLookupHtml.includes('<html lang="en" dir="ltr">') && enLookupHtml.includes('Track your order') && enLookupHtml.includes('Smoke Burger'), 'English lookup page renders LTR with English shop name');
    ok(enLookupHtml.includes(`/lang/ar?next=${encodeURIComponent(`/s/${slug}`)}`) && enLookupHtml.includes('العربية'), 'English lookup page offers Arabic toggle');

    const enLookupPost = await english.request(`/s/${slug}`, { method: 'POST', form: { number: '7', lang: 'en' } });
    const enLookup = await follow(english, enLookupPost);
    const enNotifyHtml = await enLookup.text();
    ok(enLookupPost.status === 303 && enLookup.status === 200 && enNotifyHtml.includes('<html lang="en" dir="ltr">') && enNotifyHtml.includes('Allow us to alert you') && enNotifyHtml.includes('Allow sound & vibration') && enNotifyHtml.includes('id="notifyBtn"') && !enNotifyHtml.includes('skipNotifyBtn'), 'English notify screen asks for sound/vibration permission without skip button');
    const order7 = await store.lookupOrder(shop.id, today, 7);
    ok(Boolean(order7) && order7.lang === 'en', 'English lookup creates tracking order and stores English language');
    ok(enNotifyHtml.includes(`/lang/ar?next=${encodeURIComponent(`/o/${order7.token}?step=notify`)}`) && enNotifyHtml.includes('العربية'), 'notify screen language toggle keeps the order context');

    const enNotifyAgain = await (await english.request(`/o/${order7.token}?step=notify`)).text();
    ok(enNotifyAgain.includes('id="notifyStep"') && enNotifyAgain.includes('Allow sound & vibration'), 'reopening notify step keeps selected language');
    const enStatusHtml = await (await english.request(`/o/${order7.token}`)).text();
    ok(enStatusHtml.includes('<html lang="en" dir="ltr">') && enStatusHtml.includes('Estimated time') && enStatusHtml.includes('How was your experience?') && enStatusHtml.includes('Open the restaurant on Google Maps') && enStatusHtml.includes('Order <bdi dir="ltr">#7</bdi>'), 'English status page renders with order number on the rating screen');
    ok(enStatusHtml.includes(`/lang/ar?next=${encodeURIComponent(`/o/${order7.token}`)}`), 'status page language toggle keeps the order token');

    const switchAr = await english.request(`/lang/ar?next=${encodeURIComponent(`/s/${slug}`)}`);
    const arLookupHtml = await (await english.request(`/s/${slug}`)).text();
    ok(switchAr.status === 302 && arLookupHtml.includes('<html lang="ar" dir="rtl">') && arLookupHtml.includes('تابع طلبك') && arLookupHtml.includes('English'), 'switching back restores Arabic RTL');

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
    const themedShop = await store.getShopBySlug(slug);
    ok(themedShop.theme === 'holysmash', 'theme saved on shop');
    const themedLookup = await (await customer.request(`/s/${slug}`)).text();
    ok(themedLookup.includes('theme-holysmash') && themedLookup.includes('/brands/holy-smash/logo-red.png'), 'customer page uses Holy Smash theme and logo');
    ok(themedLookup.includes('Powered by DorakQR') && !themedLookup.includes('class="brand"'), 'Holy Smash customer page hides DorakQR brand');
    const themedManifest = await getJson(`/s/${slug}/manifest.webmanifest`);
    ok(themedManifest.data.theme_color === '#9D2235' && themedManifest.data.icons[0].src === '/brands/holy-smash/icon-192.png', 'Holy Smash manifest uses red theme and icons');
    const themedStaffBoard = await (await staff.request(`/staff/${slug}`)).text();
    ok(themedStaffBoard.includes('theme-holysmash') && themedStaffBoard.includes('/brands/holy-smash/logo-red.png'), 'staff board adopts the shop theme and logo');
    ok(themedStaffBoard.includes('Powered by DorakQR') && !themedStaffBoard.includes('class="brand"'), 'staff board keeps DorakQR only as a small footer credit');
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
      try {
        await store.deleteShopCascade(shop.id);
        console.log(`Cleaned up ${shop.slug} (Firestore)`);
      } catch (error) {
        console.error('Cleanup failed:', error.message);
      }
    }
    console.log(`\n${checks - failures}/${checks} checks passed`);
    if (failures) process.exitCode = 1;
  }
})();
