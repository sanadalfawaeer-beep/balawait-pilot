'use strict';

/**
 * Black-box smoke test for the Cloudflare Worker + D1 backend.
 * Start the worker first (npm run dev), then run: npm run smoke
 * Creates a temporary shop/orders through the HTTP API and deletes the shop via the admin API at the end.
 */

import QRCode from 'qrcode-svg';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'HS-7kQ2mZ9x!';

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

  async request(pathname, { method = 'GET', form = null, json = null, headers = {} } = {}) {
    const h = { ...headers };
    if (this.cookies.size) {
      h.cookie = [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; ');
    }
    let body;
    if (form) {
      const params = new URLSearchParams();
      Object.entries(form).forEach(([key, value]) => params.append(key, value));
      h['content-type'] = 'application/x-www-form-urlencoded';
      body = params.toString();
    } else if (json) {
      h['content-type'] = 'application/json';
      body = JSON.stringify(json);
    }
    const response = await fetch(`${BASE}${pathname}`, { method, headers: h, body, redirect: 'manual' });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0];
      const [key, ...rest] = pair.split('=');
      this.cookies.set(key, rest.join('='));
    }
    return response;
  }

  async json(pathname, opts = {}) {
    const response = await this.request(pathname, { ...opts, headers: { Accept: 'application/json', ...(opts.headers || {}) } });
    let data = null;
    try {
      data = await response.json();
    } catch {}
    return { response, data };
  }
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
  let admin = null;
  let shop = null;

  try {
    const health = await (await fetch(`${BASE}/health`)).json();
    ok(health.ok === true && health.db === 'd1' && health.runtime === 'cloudflare-workers', 'health endpoint (D1 Worker)');

    /* ---------- Static assets & pilot shop ---------- */
    const css = await fetch(`${BASE}/styles.css`);
    const appjs = await fetch(`${BASE}/app.js`);
    const sw = await fetch(`${BASE}/sw.js`);
    const cssText = await css.text();
    const appjsText = await appjs.text();
    ok(css.status === 200 && cssText.includes('.theme-holysmash') && cssText.includes('.admin-shop-card'), 'static CSS served with admin redesign');
    ok(
      appjs.status === 200 && appjsText.includes('primeAlerts') &&
      appjsText.includes('CUSTOMER_POLL_VISIBLE_MS = 8000') &&
      appjsText.includes('CUSTOMER_POLL_PUSH_MS = 14000') &&
      appjsText.includes('CUSTOMER_POLL_READY_MS = 12000') &&
      appjsText.includes('CUSTOMER_POLL_SLOW_MS = 60000') &&
      appjsText.includes('STAFF_POLL_STEPS_MS = [4000, 7000, 10000]') &&
      appjsText.includes('isTerminalStatus') &&
      appjsText.includes('initCopyButtons') &&
      appjsText.includes('initAdminDialogs'),
      'static app.js served with request-budget polling and admin helpers'
    );
    const swText = await sw.text();
    ok(sw.status === 200 && swText.includes("addEventListener('push'") && swText.includes('showNotification'), 'service worker served');
    const pilot = await (await fetch(`${BASE}/s/holy-smash`)).text();
    ok(pilot.includes('theme-holysmash') && pilot.includes('/brands/holy-smash/logo-red.png') && pilot.includes('class="lang-toggle"'), 'pilot Holy Smash customer page seeded and themed');
    ok(pilot.includes('Powered by DorakQR') && !pilot.includes('BalaWait'), 'customer footer uses DorakQR brand');
    const pilotStand = await (await fetch(`${BASE}/stand/holy-smash`)).text();
    ok(
      pilotStand.includes('/brands/holy-smash/logo-white.png') && pilotStand.includes('#9D2235') &&
      pilotStand.includes('viewBox="0 0 600 600"') && pilotStand.includes('Powered by DorakQR'),
      'pilot stand poster uses the Holy Smash restaurant design and scalable QR'
    );
    const homeHtml = await (await fetch(`${BASE}/`)).text();
    ok(homeHtml.includes('DORAKQR') && homeHtml.includes('<h1>DorakQR</h1>') && !homeHtml.includes('BalaWait') && !homeHtml.includes('PIN: 1234'), 'home page uses DorakQR brand and does not expose staff PIN');
    const pilotManifest = await (await fetch(`${BASE}/s/holy-smash/manifest.webmanifest`)).json();
    ok(pilotManifest.theme_color === '#9D2235' && pilotManifest.icons[0].src === '/brands/holy-smash/icon-192.png', 'pilot manifest theme');
    const pilotShop = await (await fetch(`${BASE}/o/nope`)).status;
    ok(pilotShop === 404, 'unknown order returns 404');

    /* ---------- Admin (Arabic + English) & shop ---------- */
    const adminDefault = new Client();
    const adminPage0 = await adminDefault.request('/admin');
    const adminPage0Html = await adminPage0.text();
    ok(
      adminPage0.status === 200 && adminPage0Html.includes('<html lang="ar" dir="rtl">') &&
      adminPage0Html.includes('لوحة الإدارة') && adminPage0Html.includes('class="lang-toggle"'),
      'admin login page defaults to Arabic with language toggle'
    );

    admin = new Client();
    const switchEnAdmin = await admin.request(`/lang/en?next=${encodeURIComponent('/admin')}`);
    const adminLoginEnHtml = await (await admin.request('/admin')).text();
    ok(
      switchEnAdmin.status === 302 && adminLoginEnHtml.includes('<html lang="en" dir="ltr">') &&
      adminLoginEnHtml.includes('Log in') && adminLoginEnHtml.includes('class="lang-toggle"'),
      'admin login page supports English'
    );

    const badLogin = await admin.request('/admin/login', { method: 'POST', form: { password: 'wrong' } });
    ok(badLogin.status === 401 && (await badLogin.text()).includes('Wrong password.'), 'admin rejects wrong password');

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

    const adminHtml = await (await admin.request('/admin')).text();
    ok(adminHtml.includes(slug) && adminHtml.includes('Google review ✓'), 'admin lists shop with review link');
    ok(
      adminHtml.includes('Orders today') && adminHtml.includes('QR scans') && adminHtml.includes('Delete shop') &&
      adminHtml.includes(`/admin/qr/${slug}`) && adminHtml.includes('Copy link') &&
      adminHtml.includes(`/admin/shops/${slug}/log`) && adminHtml.includes('Daily log'),
      'admin dashboard shows stats, QR preview/download, copy link, daily log and delete'
    );
    ok(
      adminHtml.includes('Pilot shop — protected') && !adminHtml.includes('/admin/shops/holy-smash/delete') && !adminHtml.includes('Base URL:'),
      'pilot shop is protected from deletion and developer banner is gone'
    );
    ok(
      adminHtml.includes('<dialog id="createShopDialog"') && adminHtml.includes('data-dialog-open="createShopDialog"') &&
      !adminHtml.includes('settingsDialog') && !adminHtml.includes('id="create-shop"') &&
      !adminHtml.includes('id="settings"') && !adminHtml.includes('id="subscriptions"') &&
      adminHtml.includes('href="/admin/subscriptions"') && adminHtml.includes('href="/admin/settings"'),
      'create shop uses a popup; Subscriptions and Settings are pages linked beside Log out'
    );

    const settingsPageHtml = await (await admin.request('/admin/settings')).text();
    ok(
      settingsPageHtml.includes('<html lang="en" dir="ltr">') && settingsPageHtml.includes('Settings') &&
      settingsPageHtml.includes('Admin password') && settingsPageHtml.includes('current_password') &&
      settingsPageHtml.includes('Change password') && settingsPageHtml.includes('href="/admin/subscriptions"'),
      'Settings is a standalone admin page with the change-password form'
    );
    const subsPage0 = await (await admin.request('/admin/subscriptions')).text();
    ok(
      subsPage0.includes('Subscription manager') && subsPage0.includes('sub-grid') &&
      subsPage0.includes(slug) && subsPage0.includes('href="/admin/settings"'),
      'Subscription manager is a standalone admin page'
    );

    const subBad = await admin.request(`/admin/shops/${slug}/subscription`, {
      method: 'POST',
      form: { plan: 'Growth', status: 'active', fee_jod: '-5', started_on: '', renews_on: '', notes: '' }
    });
    ok(subBad.status === 302 && subBad.headers.get('location') === '/admin/subscriptions?err=subscription', 'subscription manager rejects invalid fee');
    const subSave = await admin.request(`/admin/shops/${slug}/subscription`, {
      method: 'POST',
      form: {
        plan: 'Growth',
        status: 'active',
        fee_jod: '25',
        started_on: '2026-12-01',
        renews_on: '2027-01-01',
        notes: 'Pilot plan'
      }
    });
    ok(subSave.status === 302 && subSave.headers.get('location') === '/admin/subscriptions?ok=subscription_updated', 'subscription manager saves a restaurant subscription');
    const adminSubHtml = await (await admin.request('/admin/subscriptions?ok=subscription_updated')).text();
    ok(
      adminSubHtml.includes('Subscription manager') && adminSubHtml.includes('Growth') &&
      adminSubHtml.includes('value="25"') && adminSubHtml.includes('2027-01-01') &&
      adminSubHtml.includes('Pilot plan') && adminSubHtml.includes('Subscription updated.') &&
      adminSubHtml.includes('Monthly revenue:') && adminSubHtml.includes('active'),
      'subscription page shows saved plan, fee, dates and summary'
    );
    const dashAfterSub = await (await admin.request('/admin')).text();
    ok(dashAfterSub.includes('Active · 25 JOD'), 'shop card shows subscription status badge');

    const adminAr = new Client();
    for (const [key, value] of admin.cookies) adminAr.cookies.set(key, value);
    const switchArAdmin = await adminAr.request(`/lang/ar?next=${encodeURIComponent('/admin')}`);
    const adminArHtml = await (await adminAr.request('/admin')).text();
    const adminArSubs = await (await adminAr.request('/admin/subscriptions')).text();
    const adminArSettings = await (await adminAr.request('/admin/settings')).text();
    ok(
      switchArAdmin.status === 302 && adminArHtml.includes('<html lang="ar" dir="rtl">') &&
      adminArHtml.includes('المحلات') && adminArHtml.includes('طلبات اليوم') && adminArHtml.includes('حذف المحل') &&
      adminArHtml.includes('href="/admin/subscriptions"') && adminArHtml.includes('href="/admin/settings"') &&
      adminArSubs.includes('<html lang="ar" dir="rtl">') && adminArSubs.includes('إدارة الاشتراكات') && adminArSubs.includes('حفظ الاشتراك') &&
      adminArSettings.includes('كلمة مرور الإدارة') && adminArSettings.includes('تغيير كلمة المرور'),
      'Arabic admin dashboard, subscriptions and settings pages render RTL labels'
    );

    const qr = await admin.request(`/admin/qr/${slug}`);
    const qrBody = await qr.text();
    ok(qr.status === 200 && (qr.headers.get('content-type') || '').includes('image/svg+xml') && qrBody.startsWith('<svg'), 'QR route returns SVG');
    const qrDownload = await admin.request(`/admin/qr/${slug}?download=1`);
    ok(
      qrDownload.status === 200 && (qrDownload.headers.get('content-disposition') || '').includes(`attachment; filename="dorakqr-${slug}.svg"`),
      'QR download link returns an SVG attachment'
    );

    const delProtected = await admin.request('/admin/shops/holy-smash/delete', { method: 'POST' });
    ok(
      delProtected.status === 302 && delProtected.headers.get('location') === '/admin?err=protected' && (await fetch(`${BASE}/s/holy-smash`)).status === 200,
      'protected pilot shop cannot be deleted'
    );

    const pwWrong = await admin.request('/admin/settings/password', {
      method: 'POST',
      form: { current_password: 'not-the-password', new_password: 'longenough1', confirm_password: 'longenough1' }
    });
    ok(pwWrong.status === 302 && pwWrong.headers.get('location') === '/admin/settings?err=password_current', 'password change rejects wrong current password');
    const pwShort = await admin.request('/admin/settings/password', {
      method: 'POST',
      form: { current_password: ADMIN_PASSWORD, new_password: 'short', confirm_password: 'short' }
    });
    ok(pwShort.status === 302 && pwShort.headers.get('location') === '/admin/settings?err=password_short', 'password change enforces minimum length');
    const pwMismatch = await admin.request('/admin/settings/password', {
      method: 'POST',
      form: { current_password: ADMIN_PASSWORD, new_password: 'longenough1', confirm_password: 'longenough2' }
    });
    ok(pwMismatch.status === 302 && pwMismatch.headers.get('location') === '/admin/settings?err=password_match', 'password change requires matching confirmation');

    if (process.env.SMOKE_TEST_PASSWORD === '1') {
      const tempPassword = `Smoke-${stamp}-Pass!`;
      const pwOk = await admin.request('/admin/settings/password', {
        method: 'POST',
        form: { current_password: ADMIN_PASSWORD, new_password: tempPassword, confirm_password: tempPassword }
      });
      ok(pwOk.status === 302 && pwOk.headers.get('location') === '/admin/settings?ok=password_changed', 'password change succeeds (opt-in test)');
      const oldLogin = await new Client().request('/admin/login', { method: 'POST', form: { password: ADMIN_PASSWORD } });
      ok(oldLogin.status === 401, 'old admin password rejected after change (opt-in test)');
      const newAdmin = new Client();
      const newLogin = await newAdmin.request('/admin/login', { method: 'POST', form: { password: tempPassword } });
      ok(newLogin.status === 302, 'new admin password logs in (opt-in test)');
      const restore = await newAdmin.request('/admin/settings/password', {
        method: 'POST',
        form: { current_password: tempPassword, new_password: ADMIN_PASSWORD, confirm_password: ADMIN_PASSWORD }
      });
      ok(restore.status === 302 && restore.headers.get('location') === '/admin/settings?ok=password_changed', 'password restored after opt-in test');
    }

    const stand = await admin.request(`/stand/${slug}`);
    const standHtml = await stand.text();
    const publicBase = (process.env.PUBLIC_BASE_URL || 'http://localhost:8787').replace(/\/$/, '');
    const expectedQr = new QRCode({
      content: `${publicBase}/s/${slug}`,
      padding: 1,
      width: 600,
      height: 600,
      color: '#1F3A5F',
      background: '#FFFFFF',
      ecl: 'M',
      join: true,
      pretty: false,
      xmlDeclaration: false,
      container: 'svg-viewbox'
    }).svg();
    ok(stand.status === 200 && standHtml.includes(expectedQr) && standHtml.includes('مطعم اختبار') && standHtml.includes('viewBox="0 0 600 600"'), 'stand page renders scalable QR SVG (viewBox) encoding the shop URL');

    const duplicate = await admin.request('/admin/shops', {
      method: 'POST',
      form: { name_ar: 'مكرر', slug, pin, eta: '5' }
    });
    ok(duplicate.status === 302 && (duplicate.headers.get('location') || '').includes('err=slug'), 'duplicate slug rejected');

    const editShop = await admin.request(`/admin/shops/${slug}`, {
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
    const editPage = await (await admin.request(`/admin/shops/${slug}/edit`)).text();
    ok(editPage.includes(`${reviewUrl}?updated=1`) && editPage.includes('Smoke Burger'), 'edited review URL persisted');
    const finalReviewUrl = `${reviewUrl}?updated=1`;

    /* ---------- Staff auth & board (Arabic + English) ---------- */
    const staff = new Client();
    const staffLoginHtml = await (await staff.request(`/staff/${slug}`)).text();
    ok(staffLoginHtml.includes('دخول الموظفين'), 'staff board is PIN protected');

    const unauthBoard = await fetch(`${BASE}/api/staff/${slug}/board`);
    ok(unauthBoard.status === 401, 'board API requires staff session');

    const wrongPin = await staff.request(`/staff/${slug}/login`, { method: 'POST', form: { pin: '0000' } });
    ok(wrongPin.status === 401, 'staff rejects wrong PIN');

    const staffLogin = await staff.request(`/staff/${slug}/login`, { method: 'POST', form: { pin } });
    ok(staffLogin.status === 302 && staffLogin.headers.get('location') === `/staff/${slug}`, 'staff login');

    const boardHtml = await (await staff.request(`/staff/${slug}`)).text();
    ok(boardHtml.includes('الطلبات تظهر لحالها'), 'staff board explains auto-tracking');
    ok(boardHtml.includes('data-board-version="'), 'staff page embeds initial board version');
    ok(!boardHtml.includes('newOrderDialog') && !boardHtml.includes('name="item"'), 'staff board has no seller order creation or items');
    ok(!boardHtml.includes('order summary') && !boardHtml.includes('ملخص الطلب'), 'staff board has no order summary');
    ok(boardHtml.includes('id="staffSoundBtn"') && boardHtml.includes('id="col-preparing"'), 'staff board has sound toggle and columns');
    ok(boardHtml.includes('app-top--staff') && boardHtml.includes('lang-toggle--header') && boardHtml.includes('app-top-identity'), 'staff header has identity block and language toggle');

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
    ok(!boardEnHtml.includes('الطلبات تظهر لحالها'), 'English staff board has no Arabic leftovers');

    /* ---------- Customer lookup creates tracking order ---------- */
    const customer = new Client();
    const lookupPage = await customer.request(`/s/${slug}`);
    const lookupHtml = await lookupPage.text();
    ok(lookupPage.status === 200 && lookupHtml.includes('تابع طلبك'), 'customer lookup page');
    ok(lookupHtml.includes('class="lang-toggle"') && lookupHtml.includes(`/lang/en?next=${encodeURIComponent(`/s/${slug}`)}`), 'lookup page has English language toggle');
    ok(lookupHtml.includes(`/s/${slug}/manifest.webmanifest`), 'customer page links per-shop manifest');

    const lookup5Post = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '5' } });
    const lookup5Loc = lookup5Post.headers.get('location') || '';
    ok(lookup5Post.status === 303 && /^\/o\/[A-Za-z0-9_-]+\?step=notify$/.test(lookup5Loc), 'lookup POST redirects to a refresh-safe notify URL');
    const token5 = lookup5Loc.split('/')[2].split('?')[0];
    const lookup5 = await follow(customer, lookup5Post);
    const lookup5Html = await lookup5.text();
    ok(lookup5.status === 200 && lookup5Html.includes('id="notifyStep"'), 'lookup renders alert-permission screen');
    ok(lookup5Html.includes('اسمح لنا ننبّهك') && lookup5Html.includes('اسمح بالصوت والاهتزاز') && lookup5Html.includes('id="notifyBtn"') && !lookup5Html.includes('skipNotifyBtn') && !lookup5Html.includes('بدون تنبيه'), 'notify screen asks for sound/vibration permission without skip button');
    ok(lookup5Html.includes('id="notifyBtn" disabled') && lookup5Html.includes('data-notify-tip'), 'notify button waits for JS before tap');
    ok(lookup5Html.includes('id="orderStatus"') && lookup5Html.includes('statusMount'), 'notify screen embeds hidden status card');
    const lookup5Reload = await (await customer.request(lookup5Loc)).text();
    ok(lookup5Reload.includes('id="notifyStep"') && lookup5Reload.includes('اسمح بالصوت والاهتزاز'), 'refreshing the notify URL keeps the notify step');

    const lookup5Again = await follow(customer, await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '5' } }));
    ok(lookup5Again.status === 200 && (await lookup5Again.text()).includes('id="notifyBtn"'), 'second lookup reuses the same tracking order');

    const statusPage = await fetch(`${BASE}/o/${token5}`);
    const statusHtml = await statusPage.text();
    ok(statusPage.status === 200 && statusHtml.includes('data-status="preparing"'), 'status page loads');
    ok(statusHtml.includes('id="ratingPanel"') && statusHtml.includes('class="stars"') && statusHtml.includes('data-review-url'), 'status page includes rating panel and Google URL');
    ok(statusHtml.includes('class="rating-order"') && statusHtml.includes('طلب <bdi dir="ltr">#5</bdi>'), 'rating screen shows the order number');
    ok(statusHtml.includes('id="replayAlertBtn"') && statusHtml.includes('id="stopAlertBtn"'), 'ready screen includes ring-again and stop-sound controls');
    ok(statusHtml.includes('data-eta-value') && statusHtml.includes('data-ready-at') && statusHtml.includes('data-eta-box'), 'status page includes ETA display and overdue hook');

    let statusApi = await customer.json(`/api/orders/${token5}`);
    ok(statusApi.response.status === 200 && statusApi.data.status === 'preparing' && statusApi.data.displayNumber === 5, 'status API reports preparing order');
    ok(statusApi.data.etaMin === 9 && statusApi.data.rating === null && statusApi.data.googleReviewUrl === finalReviewUrl, 'status API returns ETA, rating=null, review URL');
    ok(statusApi.data.readyAt && Number.isFinite(Date.parse(statusApi.data.readyAt)), 'status API returns readyAt timestamp');

    let boardApi = await customer.json(`/api/staff/${slug}/board`, { headers: { cookie: [...staff.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } });
    ok(boardApi.response.status === 200 && boardApi.data.counts.preparing === 1 && boardApi.data.counts.ready === 0, 'board API counts preparing order');
    ok(boardApi.data.unchanged === false && Number.isFinite(boardApi.data.version), 'board API returns a version for cheap polling');
    ok(boardApi.data.sections.preparing.includes('Mark ready') === false && boardApi.data.sections.preparing.includes('جاهز'), 'Arabic board renders Arabic action labels');
    ok(boardApi.data.sections.preparing.includes('data-order-id="' + slug + '__'), 'board preparing section renders order');
    ok(boardApi.data.sections.stats.includes('جاهز الآن') && boardApi.data.sections.stats.includes('مسحات QR') && boardApi.data.sections.stats.includes('1'), 'stats show ready-now, QR scans, tracked scan count');
    ok(!boardApi.data.sections.preparing.includes('order-items'), 'board card has no order summary');

    const boardSince = await customer.json(`/api/staff/${slug}/board?since=${boardApi.data.version}`, { headers: { cookie: [...staff.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } });
    ok(boardSince.data.ok === true && boardSince.data.unchanged === true && boardSince.data.version === boardApi.data.version && !('sections' in boardSince.data), 'unchanged board poll returns lightweight response without order reads');

    const boardEnApi = await customer.json(`/api/staff/${slug}/board`, { headers: { cookie: [...staffEn.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } });
    ok(boardEnApi.data.counts.preparing === 1 && boardEnApi.data.sections.preparing.includes('Mark ready') && boardEnApi.data.sections.preparing.includes('Cancel'), 'English board API renders localized order cards');
    ok(boardEnApi.data.sections.stats.includes('Orders today') && boardEnApi.data.sections.stats.includes('QR scans') && boardEnApi.data.sections.preparing.includes('ETA 9 min'), 'English board API renders localized stats and ETA');

    /* ---------- Request-budget behaviour (no unnecessary version bumps) ---------- */
    const staffCookie = [...staff.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const pageReload = await fetch(`${BASE}/o/${token5}`);
    const sinceAfterOpen = await customer.json(`/api/staff/${slug}/board?since=${boardApi.data.version}`, { headers: { cookie: staffCookie } });
    ok(pageReload.status === 200 && sinceAfterOpen.data.unchanged === true, 'opening the customer page does not bump board version');
    const repeatLookup = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '5' } });
    const sinceAfterLookup = await customer.json(`/api/staff/${slug}/board?since=${boardApi.data.version}`, { headers: { cookie: staffCookie } });
    ok(repeatLookup.status === 303 && sinceAfterLookup.data.unchanged === true, 'repeat lookup counts a scan without bumping board version');

    /* ---------- Push endpoints ---------- */
    const pushKey = await customer.json('/api/push/key');
    ok(pushKey.response.status === 200 && typeof pushKey.data.publicKey === 'string' && pushKey.data.publicKey.length > 40, 'push public key endpoint');
    const subBadToken = await customer.json('/api/push/subscribe', {
      method: 'POST',
      json: { token: 'nope', subscription: { endpoint: 'https://example.com/push/x', keys: { p256dh: 'a', auth: 'b' } } }
    });
    ok(subBadToken.response.status === 404, 'push subscribe rejects unknown token');
    const subBadEndpoint = await customer.json('/api/push/subscribe', {
      method: 'POST',
      json: { token: token5, subscription: { endpoint: 'http://insecure.example/x', keys: { p256dh: 'a', auth: 'b' } } }
    });
    ok(subBadEndpoint.response.status === 400, 'push subscribe rejects non-https endpoint');
    const subOk = await customer.json('/api/push/subscribe', {
      method: 'POST',
      json: { token: token5, subscription: { endpoint: `https://push.example.invalid/${stamp}`, keys: { p256dh: 'BExampleKey', auth: 'exampleAuth' } } }
    });
    ok(subOk.response.status === 200 && subOk.data.ok === true, 'push subscribe stores a valid-shaped subscription');

    /* ---------- Invalid lookup numbers ---------- */
    const badLookup1 = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: 'abc' } });
    const badLookup2 = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '0' } });
    const badLookup3 = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '10000' } });
    ok([badLookup1, badLookup2, badLookup3].every((r) => r.status === 303 && (r.headers.get('location') || '').endsWith('?err=invalid')), 'invalid order numbers redirect back with a validation error');
    const badLookupPage = await follow(customer, badLookup1);
    ok(badLookupPage.status === 200 && (await badLookupPage.text()).includes('أدخل رقم طلب صحيح'), 'invalid lookup error renders on refresh-safe GET page');

    /* ---------- Staff advances → ready ---------- */
    // Resolve the real business-date order id from the board API, then advance using it.
    const freshBoard = await customer.json(`/api/staff/${slug}/board`, { headers: { cookie: [...staff.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } });
    const orderId = (/data-order-id="([^"]+)"/.exec(freshBoard.data.sections.preparing) || [])[1];
    ok(Boolean(orderId), 'board exposes the preparing order id');
    const advReady = await staff.request(`/staff/${slug}/orders/${encodeURIComponent(orderId)}/advance`, { method: 'POST' });
    ok(advReady.status === 302 && (advReady.headers.get('location') || '').includes('ok=advanced'), 'advance tracking order to ready');
    const readyRefreshHtml = await (await fetch(`${BASE}/o/${token5}?step=notify`)).text();
    ok(readyRefreshHtml.includes('class="status-card is-ready') && !readyRefreshHtml.includes('id="notifyStep"'), 'refreshing the notify URL after ready shows the ready page');
    statusApi = await customer.json(`/api/orders/${token5}`);
    ok(statusApi.data.status === 'ready', 'status API reports ready');

    const boardAfterChange = await customer.json(`/api/staff/${slug}/board?since=${boardApi.data.version}`, { headers: { cookie: [...staff.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } });
    ok(boardAfterChange.data.unchanged === false && boardAfterChange.data.version !== boardApi.data.version && boardAfterChange.data.counts.ready === 1, 'board version bump returns fresh sections on the next poll');

    const boardEnAfter = await customer.json(`/api/staff/${slug}/board`, { headers: { cookie: [...staffEn.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } });
    ok(boardEnAfter.data.sections.ready.includes('Collected') && boardEnAfter.data.sections.ready.includes('جاهز') === false, 'English board renders ready card in English');

    /* ---------- Rating → Google redirect ---------- */
    const badRate1 = await customer.json(`/api/orders/${token5}/rate`, { method: 'POST', json: { rating: 0 } });
    const badRate2 = await customer.json(`/api/orders/${token5}/rate`, { method: 'POST', json: { rating: 6 } });
    const badRate3 = await customer.json(`/api/orders/${token5}/rate`, { method: 'POST', json: { rating: 'five' } });
    ok(badRate1.response.status === 400 && badRate2.response.status === 400 && badRate3.response.status === 400, 'invalid ratings rejected');
    const rate = await customer.json(`/api/orders/${token5}/rate`, { method: 'POST', json: { rating: 5 } });
    ok(rate.response.status === 200 && rate.data.ok === true && rate.data.rating === 5 && rate.data.redirectUrl === finalReviewUrl, 'rating stored and returns shop Google review URL');

    /* ---------- Collected & cancelled flows ---------- */
    const collect = await staff.request(`/staff/${slug}/orders/${encodeURIComponent(orderId)}/advance`, { method: 'POST' });
    ok(collect.status === 302 && (collect.headers.get('location') || '').includes('ok=collected'), 'mark order collected');
    statusApi = await customer.json(`/api/orders/${token5}`);
    ok(statusApi.data.status === 'collected' && statusApi.data.rating === 5, 'status API reports collected with rating');
    const collectedHtml = await (await fetch(`${BASE}/o/${token5}`)).text();
    ok(collectedHtml.includes('is-collected') && collectedHtml.includes('data-rating="5"') && collectedHtml.includes('كيف كانت تجربتك؟'), 'collected status page shows rating state');
    const enDoneHtml = await (await staffEn.request(`/staff/${slug}?ok=collected`)).text();
    ok(enDoneHtml.includes('Order marked collected — the customer rating screen is now showing.') && enDoneHtml.includes('Collected'), 'English staff board shows localized status and messages');

    const lookup6Post = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '6' } });
    const lookup6 = await follow(customer, lookup6Post);
    ok(lookup6Post.status === 303 && lookup6.status === 200 && (await lookup6.text()).includes('id="notifyStep"'), 'second customer lookup creates new tracking order');
    const order6Id = (/data-order-id="([^"]+)"/.exec((await (await customer.json(`/api/staff/${slug}/board`, { headers: { cookie: [...staff.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } })).data.sections.preparing) || [''])[0]).replace('data-order-id="', '').replace('"', '');
    await staff.request(`/staff/${slug}/orders/${encodeURIComponent(order6Id)}/cancel`, { method: 'POST' });
    const lookup6AgainPost = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '6' } });
    ok(lookup6AgainPost.status === 303 && (lookup6AgainPost.headers.get('location') || '').endsWith('?err=cancelled'), 'cancelled order lookup redirects with cancelled error');
    const lookup6Again = await follow(customer, lookup6AgainPost);
    ok(lookup6Again.status === 200 && (await lookup6Again.text()).includes('هذا الطلب ملغي'), 'cancelled order lookup shows cancelled message');
    const lookup5After = await customer.request(`/s/${slug}`, { method: 'POST', form: { number: '5' } });
    ok(lookup5After.status === 303 && lookup5After.headers.get('location') === `/o/${token5}`, 'collected number redirects to final status page');

    /* ---------- English / Arabic switch ---------- */
    const badNext = await fetch(`${BASE}/lang/en?next=//evil.example`, { redirect: 'manual' });
    ok(badNext.status === 302 && badNext.headers.get('location') === '/', 'language switch blocks open redirects');
    const english = new Client();
    const switchEn = await english.request(`/lang/en?next=${encodeURIComponent(`/s/${slug}`)}`);
    const enLookupHtml = await (await english.request(`/s/${slug}`)).text();
    ok(switchEn.status === 302 && enLookupHtml.includes('<html lang="en" dir="ltr">') && enLookupHtml.includes('Track your order') && enLookupHtml.includes('Smoke Burger') && enLookupHtml.includes('العربية'), 'English lookup page renders LTR with switch back');
    const enLookupPost = await english.request(`/s/${slug}`, { method: 'POST', form: { number: '7', lang: 'en' } });
    const enNotifyHtml = await (await follow(english, enLookupPost)).text();
    ok(enLookupPost.status === 303 && enNotifyHtml.includes('<html lang="en" dir="ltr">') && enNotifyHtml.includes('Allow us to alert you') && enNotifyHtml.includes('Allow sound & vibration') && !enNotifyHtml.includes('skipNotifyBtn'), 'English notify screen renders');
    const enToken7 = (enNotifyHtml.match(/data-token="([^"]+)"/) || [])[1];
    ok(enNotifyHtml.includes(`/lang/ar?next=${encodeURIComponent(`/o/${enToken7}?step=notify`)}`), 'notify screen language toggle keeps the order context');
    const enStatusHtml = await (await english.request(`/o/${enToken7}`)).text();
    ok(enStatusHtml.includes('Estimated time') && enStatusHtml.includes('How was your experience?') && enStatusHtml.includes('Taking longer than expected') === false && enStatusHtml.includes('Order <bdi dir="ltr">#7</bdi>'), 'English status page renders with rating order number');

    /* ---------- Daily log in the admin panel ---------- */
    const logPage = await admin.request(`/admin/shops/${slug}/log`);
    const logHtml = await logPage.text();
    const logDateMatch = new RegExp(`/admin/shops/${slug}/log/(\\d{4}-\\d{2}-\\d{2})`).exec(logHtml);
    ok(
      logPage.status === 200 && logHtml.includes('Daily log') && logHtml.includes('Today') &&
      logHtml.includes('Orders') && logHtml.includes('QR scans') && logHtml.includes('Unfinished') &&
      logHtml.includes('4:00 AM (Amman time)'),
      'admin daily log renders today row and reset explanation'
    );
    ok(Boolean(logDateMatch), 'daily log links each day to its detail page');
    const logDay = logDateMatch ? logDateMatch[1] : '';
    const dayDetail = await admin.request(`/admin/shops/${slug}/log/${logDay}`);
    const dayDetailHtml = await dayDetail.text();
    ok(
      dayDetail.status === 200 && dayDetailHtml.includes('Orders that day') &&
      dayDetailHtml.includes('#5') && dayDetailHtml.includes('#6') && dayDetailHtml.includes('#7') &&
      dayDetailHtml.includes('Picked up') && dayDetailHtml.includes('Cancelled') && dayDetailHtml.includes('★ 5'),
      'daily log day detail lists orders, statuses and ratings'
    );
    const logFuture = await admin.request(`/admin/shops/${slug}/log/2999-01-01`);
    const logBadDate = await admin.request(`/admin/shops/${slug}/log/not-a-date`);
    ok(logFuture.status === 302 && logBadDate.status === 404, 'daily log rejects invalid and future dates');

    /* ---------- Cleanup via admin delete ---------- */
    const del = await admin.request(`/admin/shops/${slug}/delete`, { method: 'POST' });
    ok(del.status === 302 && (del.headers.get('location') || '').includes('ok=shop_deleted'), 'admin deletes shop cascade');
    const afterDelete = await fetch(`${BASE}/s/${slug}`);
    ok(afterDelete.status === 404, 'deleted shop no longer served');
    shop = null;
  } catch (error) {
    failures += 1;
    console.error('FAIL  unexpected error');
    console.error(error);
  } finally {
    if (admin && shop) {
      try {
        await admin.request(`/admin/shops/${shop}/delete`, { method: 'POST' });
      } catch {}
    }
    console.log(`\n${checks - failures}/${checks} checks passed`);
    if (failures) process.exitCode = 1;
  }
})();
