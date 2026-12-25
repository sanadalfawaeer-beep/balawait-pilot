'use strict';

const TZ = 'Asia/Amman';

const esc = (value) =>
  String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));

const fmtTime = (iso) => {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(date);
};

const fmtDate = (iso) => {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    day: '2-digit',
    month: 'short'
  }).format(new Date(iso));
};

const elapsed = (iso) => {
  if (!iso) return '—';
  const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  const mins = Math.floor(seconds / 60);
  const secs = String(seconds % 60).padStart(2, '0');
  return `${mins}:${secs}`;
};

const fmtMinutes = (value, lang = 'ar') => {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  const unit = normalizeLang(lang) === 'en' ? 'min' : 'د';
  return n < 10 ? `${n.toFixed(1)} ${unit}` : `${Math.round(n)} ${unit}`;
};

const nextAction = (status, lang = 'ar') => ({
  new: { label: st(lang, 'action_start'), cls: 'btn--primary' },
  preparing: { label: st(lang, 'action_ready'), cls: 'btn--accent' },
  ready: { label: st(lang, 'action_collected'), cls: 'btn--success' }
}[status] || null);

const previousStatus = {
  preparing: 'new',
  ready: 'preparing',
  collected: 'ready'
};

const canUndo = (order) => {
  if (!previousStatus[order.status]) return false;
  const changed = Date.parse(order.status_changed_at || order.created_at);
  return Number.isFinite(changed) && Date.now() - changed <= 30000;
};

const readyAtIso = (order) =>
  new Date(Date.parse(order.created_at) + Number(order.eta_min) * 60000).toISOString();

const readyBy = (order) => fmtTime(readyAtIso(order));

const markSvg = (cls = 'mark') => `
  <svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="32" cy="32" r="30" fill="#2F5E8E"/>
    <text x="30" y="50" text-anchor="middle" font-family="Fraunces, Georgia, serif"
          font-weight="600" font-size="60" fill="#FBF3E2">D</text>
    <circle cx="52" cy="14" r="3" fill="#F1C166"/>
  </svg>`;

const brand = () => `
  <div class="brand">
    ${markSvg()}
    <span>
      <span class="wordmark">DORAKQR</span>
      <span class="wordmark-ar" lang="ar" dir="rtl">دورك</span>
    </span>
  </div>`;

const THEMES = {
  balawait: {
    key: 'balawait',
    themeColor: '#2F5E8E',
    background: '#EFE3C4',
    appleIcon: '/icons/apple-touch-icon.png',
    icon192: '/icons/icon-192.png',
    icon512: '/icons/icon-512.png',
    appTitle: 'DorakQR'
  },
  holysmash: {
    key: 'holysmash',
    themeColor: '#9D2235',
    background: '#FBF6EE',
    appleIcon: '/brands/holy-smash/apple-touch-icon.png',
    icon192: '/brands/holy-smash/icon-192.png',
    icon512: '/brands/holy-smash/icon-512.png',
    appTitle: 'Holy Smash Burger',
    logoRed: '/brands/holy-smash/logo-red.png',
    logoWhite: '/brands/holy-smash/logo-white.png'
  }
};

const themeOf = (shop) => (shop && shop.theme === 'holysmash' ? THEMES.holysmash : THEMES.balawait);

const hsWave = () => `
  <div class="hs-wave" aria-hidden="true">
    <svg viewBox="0 0 300 12" preserveAspectRatio="none">
      <path d="M0 6 Q 12.5 0 25 6 T 50 6 T 75 6 T 100 6 T 125 6 T 150 6 T 175 6 T 200 6 T 225 6 T 250 6 T 275 6 T 300 6"
            fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
    </svg>
  </div>`;

const customerBrand = (shop) => {
  const theme = themeOf(shop);
  if (theme.key === 'holysmash') {
    const alt = esc(shop.name_en || 'Holy Smash Burger');
    return `
      <div class="hs-brand">
        <img class="hs-logo hs-logo--red" src="${theme.logoRed}" alt="${alt}">
        <img class="hs-logo hs-logo--white" src="${theme.logoWhite}" alt="${alt}">
      </div>`;
  }
  return brand();
};

const poweredLine = (shop) =>
  themeOf(shop).key === 'holysmash' ? '<p class="powered">Powered by DorakQR</p>' : '';

/* ---------- Customer translations (Arabic + English) ---------- */

const CUSTOMER_T = {
  ar: {
    switch_label: 'English',
    switch_lang: 'en',
    switch_aria: 'Switch to English',
    title_lookup: 'تابع طلبك — {shop}',
    lookup_h1: 'تابع طلبك',
    lookup_sub: 'أدخل رقم الطلب اللي على الفاتورة أو الكوب.',
    order_number: 'رقم الطلب',
    track_btn: 'تابع طلبي',
    no_app: 'بدون تطبيق · بدون حساب',
    title_order: 'طلب #{number} — {shop}',
    notify_h1: 'اسمح لنا ننبّهك',
    notify_lead: 'نحتاج إذنك نشغّل صوت واهتزاز أول ما طلب <strong>#{number}</strong> يجهز.',
    notify_li1: 'بنشغّل صوت تجربة ونهزّ التلفون فوراً للتأكيد.',
    notify_li2: 'لما يجهز الطلب بيرنّ التلفون ويهتز لحد ما توقّفه.',
    notify_li3: 'أبقِ الصفحة مفتوحة — بدون تطبيق وبدون حساب.',
    notify_btn: 'اسمح بالصوت والاهتزاز',
    notify_hint: 'إذا طلب منك المتصفح السماح بالإشعارات، اضغط «سماح».',
    status_preparing: 'قيد التحضير',
    status_ready: 'جاهز',
    status_collected: 'تم التسليم',
    status_cancelled: 'ملغي',
    eta_label: 'الوقت المتوقع',
    ready_around: 'جاهز حوالي {time}',
    eta_overdue: 'أكثر من الوقت المتوقع',
    eta_overdue_hint: 'كان المتوقع يجهز حوالي {time}',
    notify_default: 'أبقِ الصفحة مفتوحة ليصلك التنبيه',
    notify_enable: 'فعّل الصوت والاهتزاز',
    ready_title: 'طلبك جاهز',
    ready_sub: 'تفضل عالكاونتر — منستناك',
    ready_show: 'أظهر هذه الشاشة عند الكاشير',
    ready_rate_btn: 'استلمت طلبي — قيّم تجربتك',
    ready_replay_btn: 'رنّ التنبيه',
    ready_stop_btn: 'إيقاف الصوت',
    cancelled_title: 'تم إلغاء الطلب',
    cancelled_sub: 'احكي مع الموظف إذا في أي سؤال',
    rating_order: 'طلب',
    rating_title: 'كيف كانت تجربتك؟',
    rating_sub: 'قيّم تجربتك في {shop} — رأيك يفرق.',
    rating_hint_redirect: 'بعد التقييم رح نوديك على صفحة المحل على جوجل مابس',
    rating_hint_none: 'شكراً لتقييمك',
    rating_thanks: 'شكراً لتقييمك!',
    rating_open_google: 'افتح صفحة المحل على جوجل مابس',
    rating_aria: 'التقييم من 1 إلى 5',
    rating_star_aria: '{n} من 5',
    title_ready: '✓ طلبك #{number} جاهز — {shop}',
    title_collected: 'قيّم تجربتك — {shop}',
    title_cancelled: 'تم إلغاء الطلب — {shop}',
    err_rate: 'محاولات كثيرة. جرّب بعد شوي.',
    err_invalid: 'أدخل رقم طلب صحيح (1 – 9999).',
    err_cancelled: 'هذا الطلب ملغي — احكي مع الموظف.',
    err_server: 'صار خطأ. جرّب مرة ثانية.',
    err_lookup: 'ما لقينا طلب بهذا الرقم اليوم. تأكد من الرقم أو اسأل الموظف.',
    tip_insecure: 'إشعارات المتصفح تحتاج اتصال آمن (HTTPS) — الصوت والاهتزاز شغالين طول ما الصفحة مفتوحة. افتح رابط الموقع الآمن للإشعارات.',
    tip_inapp: 'إشعارات المتصفح ما تشتغل داخل تطبيقات مثل واتساب وإنستغرام — الصوت والاهتزاز شغالين طول ما الصفحة مفتوحة. افتح الرابط في Chrome أو Safari.',
    tip_unsupported: 'هذا المتصفح ما بيدعم إشعارات المتصفح — الصوت والاهتزاز شغالين طول ما الصفحة مفتوحة. افتح الرابط في Chrome أو Safari.',
    tip_denied: 'إشعارات المتصفح محظورة لهذا الموقع — الصوت والاهتزاز بيشتغلوا طول ما الصفحة مفتوحة. للسماح: اضغط أيقونة القفل جنب الرابط ← الإشعارات ← سماح.',
    tip_dismissed: 'لازم تضغط «سماح» لما يطلب منك المتصفح الإشعارات. الصوت والاهتزاز شغالين طول ما الصفحة مفتوحة.',
    tip_push_failed: 'إشعارات النظام ما اشتغلت — الصوت والاهتزاز شغالين طول ما الصفحة مفتوحة.',
    push_ready_title: 'طلبك #{number} جاهز ☕',
    push_ready_body: 'طلب #{number} من {shop} جاهز — تفضل عالكاونتر',
    push_welcome_title: 'التنبيهات مفعّلة ✓',
    push_welcome_body: 'رح نوصلك إشعار أول ما طلب #{number} يجهز.'
  },
  en: {
    switch_label: 'العربية',
    switch_lang: 'ar',
    switch_aria: 'Switch to Arabic',
    title_lookup: 'Track your order — {shop}',
    lookup_h1: 'Track your order',
    lookup_sub: 'Enter the order number printed on your receipt or cup.',
    order_number: 'Order number',
    track_btn: 'Track my order',
    no_app: 'No app · No account',
    title_order: 'Order #{number} — {shop}',
    notify_h1: 'Allow us to alert you',
    notify_lead: 'We need your permission to play sound and vibrate as soon as order <strong>#{number}</strong> is ready.',
    notify_li1: "We'll play a test sound and vibrate right away to confirm.",
    notify_li2: 'When the order is ready, the phone will ring and vibrate until you stop it.',
    notify_li3: 'Keep this page open — no app, no account.',
    notify_btn: 'Allow sound & vibration',
    notify_hint: 'If your browser asks to allow notifications, tap Allow.',
    status_preparing: 'Preparing',
    status_ready: 'Ready',
    status_collected: 'Picked up',
    status_cancelled: 'Cancelled',
    eta_label: 'Estimated time',
    ready_around: 'Ready around {time}',
    eta_overdue: 'Taking longer than expected',
    eta_overdue_hint: 'Expected around {time}',
    notify_default: 'Keep this page open to get your alert',
    notify_enable: 'Turn on sound & vibration',
    ready_title: 'Your order is ready',
    ready_sub: "Pick it up at the counter — we're waiting for you",
    ready_show: 'Show this screen at the counter',
    ready_rate_btn: 'I got my order — rate your visit',
    ready_replay_btn: 'Ring alert',
    ready_stop_btn: 'Stop sound',
    cancelled_title: 'Order cancelled',
    cancelled_sub: 'Please ask the staff if you have any questions',
    rating_order: 'Order',
    rating_title: 'How was your experience?',
    rating_sub: 'Rate your experience at {shop} — your feedback matters.',
    rating_hint_redirect: "After you rate, we'll take you to the restaurant's Google Maps page.",
    rating_hint_none: 'Thanks for your rating!',
    rating_thanks: 'Thanks for your rating!',
    rating_open_google: 'Open the restaurant on Google Maps',
    rating_aria: 'Rating from 1 to 5',
    rating_star_aria: '{n} of 5',
    title_ready: '✓ Order #{number} is ready — {shop}',
    title_collected: 'Rate your visit — {shop}',
    title_cancelled: 'Order cancelled — {shop}',
    err_rate: 'Too many attempts. Please try again shortly.',
    err_invalid: 'Enter a valid order number (1 – 9999).',
    err_cancelled: 'This order was cancelled — please ask the staff.',
    err_server: 'Something went wrong. Please try again.',
    err_lookup: "We couldn't find an order with that number today. Check the number or ask the staff.",
    tip_insecure: "Browser notifications need a secure (HTTPS) connection — sound and vibration work while the page is open. Open the site's HTTPS link for notifications.",
    tip_inapp: "Browser notifications don't work inside apps like WhatsApp or Instagram — sound and vibration work while the page is open. Open this link in Chrome or Safari.",
    tip_unsupported: "This browser doesn't support browser notifications — sound and vibration work while the page is open. Open this link in Chrome or Safari.",
    tip_denied: 'Browser notifications are blocked for this site — sound and vibration still work while the page is open. To allow them: tap the lock icon in the address bar → Notifications → Allow.',
    tip_dismissed: 'Please tap “Allow” when the browser asks for notifications. Sound and vibration work while the page is open either way.',
    tip_push_failed: "System notifications didn't work — sound and vibration still work while the page is open.",
    push_ready_title: 'Order #{number} is ready ☕',
    push_ready_body: 'Order #{number} at {shop} is ready — pick it up at the counter.',
    push_welcome_title: 'Notifications are on ✓',
    push_welcome_body: "We'll notify you as soon as order #{number} is ready."
  }
};

const normalizeLang = (lang) => (lang === 'en' ? 'en' : 'ar');

const ct = (lang, key, vars = null) => {
  const table = CUSTOMER_T[normalizeLang(lang)] || CUSTOMER_T.ar;
  let text = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : key;
  if (vars) {
    Object.keys(vars).forEach((name) => {
      text = text.replace(new RegExp(`\\{${name}\\}`, 'g'), String(vars[name]));
    });
  }
  return text;
};

/* ---------- Staff translations (Arabic + English) ---------- */

const STAFF_T = {
  chooser_title: { ar: 'اختر المحل — DorakQR', en: 'Choose a shop — DorakQR' },
  chooser_h1: { ar: 'اختر المحل', en: 'Choose a shop' },
  chooser_sub: { ar: 'اختر المطعم أو الكافيه عشان تكمل للوحة الموظفين.', en: 'Pick the restaurant or café to continue to the staff board.' },
  chooser_empty: { ar: 'ما في محلات بعد. أضف محل من لوحة الإدارة.', en: 'No shops yet. Add a shop from the admin panel.' },
  eta_short: { ar: 'ETA {n} د', en: 'ETA {n} min' },
  home: { ar: 'الرئيسية', en: 'Home' },
  admin: { ar: 'الإدارة', en: 'Admin' },
  login_title: { ar: 'دخول الموظفين — {shop}', en: 'Staff login — {shop}' },
  login_h1: { ar: 'دخول الموظفين', en: 'Staff login' },
  login_sub: { ar: 'أدخل رمز المحل السري.', en: 'Enter the shop PIN.' },
  pin_label: { ar: 'رمز الدخول', en: 'PIN' },
  login_btn: { ar: 'دخول', en: 'Log in' },
  change_shop: { ar: 'تغيير المحل', en: 'Change shop' },
  customer_view: { ar: 'واجهة الزبون', en: 'Customer view' },
  board_title: { ar: 'لوحة {shop}', en: 'Staff board — {shop}' },
  connected: { ar: 'متصل', en: 'Online' },
  offline: { ar: 'لا يوجد اتصال — إعادة المحاولة', en: 'Offline — retrying' },
  sound_off: { ar: 'تنبيه صوتي', en: 'Sound alert' },
  sound_on: { ar: 'الصوت شغال ✓', en: 'Sound on ✓' },
  qr_poster: { ar: 'بوستر QR', en: 'QR poster' },
  logout: { ar: 'خروج', en: 'Log out' },
  stat_today: { ar: 'طلبات اليوم', en: 'Orders today' },
  stat_preparing: { ar: 'قيد التحضير', en: 'Preparing' },
  stat_ready_now: { ar: 'جاهز الآن', en: 'Ready now' },
  stat_avg_prep: { ar: 'متوسط التحضير', en: 'Avg prep' },
  stat_on_time: { ar: 'على الوقت', en: 'On time' },
  stat_qr: { ar: 'مسحات QR', en: 'QR scans' },
  mode_title: { ar: 'الطلبات تظهر لحالها', en: 'Orders appear automatically' },
  mode_hint: {
    ar: 'أول ما الزبون يمسح الـQR ويكتب رقمه، بيطلع الطلب هون. اضغط «جاهز» لما يجهز، و«تم التسليم» لما يستلمه — وبعدها بتطلعله شاشة التقييم.',
    en: 'As soon as a customer scans the QR and enters their number, the order appears here. Tap “Mark ready” when it is done, and “Collected” when they pick it up — then their rating screen opens.'
  },
  col_preparing: { ar: 'قيد التحضير', en: 'Preparing' },
  col_ready: { ar: 'جاهز', en: 'Ready' },
  empty_preparing: { ar: 'ما في طلبات قيد التحضير. أول ما زبون يمسح الـQR ويكتب رقمه، بيطلع الطلب هون.', en: 'No orders in preparation. Once a customer scans the QR and enters their number, the order will appear here.' },
  empty_ready: { ar: 'ما في طلبات جاهزة.', en: 'No ready orders.' },
  done_today: { ar: 'خلصت اليوم', en: 'Done today' },
  rating_short: { ar: 'تقييم {rating}/5', en: 'Rating {rating}/5' },
  action_start: { ar: 'ابدأ التحضير', en: 'Start preparing' },
  action_ready: { ar: 'جاهز', en: 'Mark ready' },
  action_collected: { ar: 'تم التسليم', en: 'Collected' },
  undo: { ar: 'تراجع', en: 'Undo' },
  cancel: { ar: 'إلغاء', en: 'Cancel' },
  cancel_confirm: { ar: 'تلغي هذا الطلب؟', en: 'Cancel this order?' },
  msg_advanced: { ar: 'تم تحديث الطلب.', en: 'Order updated.' },
  msg_undone: { ar: 'تم التراجع خطوة.', en: 'Undid the last step.' },
  msg_cancelled: { ar: 'تم إلغاء الطلب.', en: 'Order cancelled.' },
  msg_collected: { ar: 'تم تسليم الطلب — بتطلع للزبون شاشة التقييم.', en: 'Order marked collected — the customer rating screen is now showing.' },
  err_pin: { ar: 'الرمز غلط. جرّب مرة ثانية.', en: 'Wrong PIN. Try again.' },
  err_rate: { ar: 'محاولات كثيرة. جرّب بعد شوي.', en: 'Too many attempts. Try again shortly.' },
  err_undo_late: { ar: 'ما فيك تراجع بعد 30 ثانية.', en: 'Undo is only available for 30 seconds.' },
  err_undo_none: { ar: 'ما في خطوة سابقة.', en: 'No previous step to undo.' },
  err_not_found: { ar: 'الطلب مش موجود.', en: 'Order not found.' },
  err_server: { ar: 'صار خطأ. جرّب مرة ثانية.', en: 'Something went wrong. Try again.' }
};

const STAFF_CODES = {
  advanced: 'msg_advanced',
  undone: 'msg_undone',
  cancelled: 'msg_cancelled',
  collected: 'msg_collected',
  pin: 'err_pin',
  rate: 'err_rate',
  undo_late: 'err_undo_late',
  undo_none: 'err_undo_none',
  not_found: 'err_not_found',
  server: 'err_server'
};

const st = (lang, key, vars = null) => {
  const entry = STAFF_T[key];
  let text = entry ? entry[normalizeLang(lang)] : key;
  if (vars) {
    Object.keys(vars).forEach((name) => {
      text = text.replace(new RegExp(`\\{${name}\\}`, 'g'), String(vars[name]));
    });
  }
  return text;
};

const staffText = (lang, code) => (STAFF_CODES[code] ? st(lang, STAFF_CODES[code]) : null);

const shopName = (shop, lang) =>
  normalizeLang(lang) === 'en' && shop.name_en ? shop.name_en : shop.name_ar;

const etaCopy = (lang, eta) => {
  const n = Number(eta);
  if (normalizeLang(lang) === 'en') return n <= 0 ? 'under 1 min' : `~${n} min`;
  if (n <= 0) return 'أقل من دقيقة';
  if (n === 1) return '~دقيقة';
  if (n === 2) return '~دقيقتان';
  if (n <= 10) return `~${n} دقائق`;
  return `~${n} دقيقة`;
};

const customerErrorMessage = (lang, code) => ct(lang, ({
  rate: 'err_rate',
  invalid: 'err_invalid',
  cancelled: 'err_cancelled',
  server: 'err_server',
  lookup: 'err_lookup'
}[code] || 'err_server'));

const globeSvg = () => `
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>
  </svg>`;

const langToggle = (lang, next = '/', extraClass = '') => {
  const current = normalizeLang(lang);
  const target = ct(current, 'switch_lang');
  const safeNext = typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') ? next : '/';
  const cls = extraClass ? `lang-toggle ${extraClass}` : 'lang-toggle';
  return `<a class="${cls}" href="/lang/${target}?next=${encodeURIComponent(safeNext)}" lang="${target}" hreflang="${target}" aria-label="${esc(ct(current, 'switch_aria'))}">${globeSvg()}<span>${esc(ct(current, 'switch_label'))}</span></a>`;
};

const layout = ({ title, body, scripts = true, manifest = '/manifest.webmanifest', theme = null, lang = 'ar' }) => {
  const t = theme || THEMES.balawait;
  const l = normalizeLang(lang);
  return `<!doctype html>
<html lang="${l}" dir="${l === 'en' ? 'ltr' : 'rtl'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="${t.themeColor}">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="default">
  <meta name="apple-mobile-web-app-title" content="${esc(t.appTitle)}">
  <meta name="format-detection" content="telephone=no">
  <title>${esc(title)}</title>
  <link rel="manifest" href="${esc(manifest)}">
  <link rel="icon" href="${t.icon192}" type="image/png">
  <link rel="apple-touch-icon" href="${t.appleIcon}">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Anton&family=Archivo:wght@400;500;600;700;800&family=Baloo+2:wght@400..800&family=Baloo+Bhaijaan+2:wght@400..800&family=Cairo:wght@400;600;700;800;900&family=DM+Sans:wght@400;500;700&family=Fraunces:opsz,wght@9..144,400..700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/styles.css">
</head>
<body${t.key === 'holysmash' ? ' class="theme-holysmash"' : ''}>
${body}
${scripts ? '<script src="/app.js" defer></script>' : ''}
</body>
</html>`;
};

const banner = (kind, text) =>
  text ? `<div class="banner banner--${kind}">${esc(text)}</div>` : '';

/* ---------- Customer ---------- */

const customerLookupPage = (shop, { error = null, lang = 'ar', next = '/' } = {}) => {
  const l = normalizeLang(lang);
  const name = esc(shopName(shop, l));
  return layout({
    title: ct(l, 'title_lookup', { shop: shopName(shop, l) }),
    manifest: `/s/${encodeURIComponent(shop.slug)}/manifest.webmanifest`,
    theme: themeOf(shop),
    lang: l,
    body: `
  <main class="customer-shell">
    <div class="customer-wrap">
      <div class="customer-topbar">${langToggle(l, next)}</div>
      <section class="customer-card lookup-card">
        ${customerBrand(shop)}
        ${hsWave()}
        <p class="shop-label">${name}</p>
        <h1>${ct(l, 'lookup_h1')}</h1>
        <p class="muted">${ct(l, 'lookup_sub')}</p>
        ${banner('error', error)}
        <form method="post" action="/s/${esc(shop.slug)}" class="lookup-form">
          <input type="hidden" name="lang" value="${l}">
          <label for="number">${ct(l, 'order_number')}</label>
          <input id="number" name="number" inputmode="numeric" pattern="[0-9]*"
                 required autofocus autocomplete="off" placeholder="12" maxlength="4">
          <button class="btn btn--primary btn--block">${ct(l, 'track_btn')}</button>
        </form>
        <p class="hint">${ct(l, 'no_app')}</p>
        ${poweredLine(shop)}
      </section>
    </div>
  </main>`
  });
};

const customerStatusLabel = (status, lang = 'ar') => {
  const key = status === 'ready' ? 'status_ready'
    : status === 'collected' ? 'status_collected'
      : status === 'cancelled' ? 'status_cancelled'
        : 'status_preparing';
  return ct(lang, key);
};

const readyCopy = (order, lang = 'ar') => {
  if (order.status === 'cancelled') {
    return { check: '!', title: ct(lang, 'cancelled_title'), sub: ct(lang, 'cancelled_sub') };
  }
  return { check: '✓', title: ct(lang, 'ready_title'), sub: ct(lang, 'ready_sub') };
};

const statusCardSection = (shop, order, lang = 'ar') => {
  const l = normalizeLang(lang);
  const isReady = order.status === 'ready';
  const isCollected = order.status === 'collected';
  const isCancelled = order.status === 'cancelled';
  const ready = readyCopy(order, l);
  const reviewUrl = shop.google_review_url || '';
  const name = esc(shopName(shop, l));
  const number = Number(order.display_number);
  const eta = Number(order.eta_min);
  const readyAtMs = Date.parse(readyAtIso(order));
  const isOverdue = order.status === 'preparing' && Number.isFinite(readyAtMs) && Date.now() > readyAtMs;
  return `
    <section class="status-card ${isReady ? 'is-ready' : ''} ${isCollected ? 'is-collected' : ''} ${isCancelled ? 'is-cancelled' : ''}"
             id="orderStatus"
             data-token="${esc(order.token)}"
             data-status="${esc(order.status)}"
             data-display-number="${number}"
             data-eta-min="${eta}"
             data-created="${esc(order.created_at)}"
             data-ready-at="${esc(readyAtIso(order))}"
             data-rating="${order.rating ? Number(order.rating) : 0}"
             data-review-url="${esc(reviewUrl)}"
             data-shop-name="${name}">
      <div class="status-head">
        ${customerBrand(shop)}
        <span class="shop-chip">${name}</span>
      </div>
      ${hsWave()}

      <div id="activePanel" class="active-panel">
        <div class="order-number">#${number}</div>
        <div class="status-label" data-status-label>${customerStatusLabel(order.status, l)}</div>
        <div class="eta-box eta-box--primary ${isOverdue ? 'is-overdue' : ''}" data-eta-box data-ready-time="${esc(readyBy(order))}">
          <span class="eta-label">${ct(l, 'eta_label')}</span>
          <strong class="eta-value ${isOverdue ? 'is-overdue' : ''}" data-eta-value>${isOverdue ? ct(l, 'eta_overdue') : etaCopy(l, eta)}</strong>
          <span class="eta-hint" data-ready-by>${isOverdue ? ct(l, 'eta_overdue_hint', { time: readyBy(order) }) : ct(l, 'ready_around', { time: readyBy(order) })}</span>
        </div>
        <div class="notify-state" id="notifyState">${ct(l, 'notify_default')}</div>
        <button type="button" class="btn btn--secondary btn--block hidden" id="enableNotifyBtn">${ct(l, 'notify_enable')}</button>
        <p class="notify-tip hidden" data-notify-tip role="status"></p>
        <p class="hint">${ct(l, 'no_app')}</p>
      </div>

      <div id="readyPanel" class="ready-panel">
        <div class="ready-check">${ready.check}</div>
        <h2 id="readyTitle">${ready.title}</h2>
        <div class="ready-number-label">${ct(l, 'order_number')}</div>
        <div class="ready-number">#${number}</div>
        <p id="readySub">${ready.sub}</p>
        ${isCancelled ? '' : `
          <p class="hint">${ct(l, 'ready_show')}</p>
          <button type="button" class="btn btn--secondary btn--block ready-rate-btn" id="collectedBtn">${ct(l, 'ready_rate_btn')}</button>
          <div class="ready-alert-actions">
            <button type="button" class="alert-pill" id="replayAlertBtn">${ct(l, 'ready_replay_btn')}</button>
            <button type="button" class="alert-pill hidden" id="stopAlertBtn">${ct(l, 'ready_stop_btn')}</button>
          </div>`}
      </div>

      <div id="ratingPanel" class="rating-panel">
        <div class="rating-order">${esc(ct(l, 'rating_order'))} <bdi dir="ltr">#${number}</bdi></div>
        <div class="rating-badge" aria-hidden="true">★</div>
        <h2 id="ratingTitle">${ct(l, 'rating_title')}</h2>
        <p id="ratingSub">${esc(ct(l, 'rating_sub', { shop: shopName(shop, l) }))}</p>
        <div class="stars" id="stars" role="group" aria-label="${esc(ct(l, 'rating_aria'))}">
          ${[1, 2, 3, 4, 5].map((n) => `
            <button type="button" class="star" data-rating="${n}" aria-label="${esc(ct(l, 'rating_star_aria', { n }))}">★</button>`).join('')}
        </div>
        <p class="rating-thanks hidden" id="ratingThanks">${ct(l, 'rating_thanks')}</p>
        <p class="hint" id="ratingHint">${reviewUrl ? ct(l, 'rating_hint_redirect') : ''}</p>
        ${reviewUrl ? `<a class="btn btn--secondary btn--block hidden" id="reviewLink" href="${esc(reviewUrl)}" target="_blank" rel="noopener">${ct(l, 'rating_open_google')}</a>` : ''}
      </div>
      ${poweredLine(shop)}
    </section>`;
};

const customerStatusPage = (shop, order, { lang = 'ar', next = '/' } = {}) => {
  const l = normalizeLang(lang);
  const isReady = order.status === 'ready' || order.status === 'collected';
  const isCollected = order.status === 'collected';
  const isCancelled = order.status === 'cancelled';
  const name = shopName(shop, l);
  const pageTitle = isCancelled
    ? ct(l, 'title_cancelled', { shop: name })
    : isCollected
      ? ct(l, 'title_collected', { shop: name })
      : isReady
        ? ct(l, 'title_ready', { number: Number(order.display_number), shop: name })
        : ct(l, 'title_order', { number: Number(order.display_number), shop: name });
  return layout({
    title: pageTitle,
    manifest: `/s/${encodeURIComponent(shop.slug)}/manifest.webmanifest`,
    theme: themeOf(shop),
    lang: l,
    body: `
  <main class="customer-shell">
    <div class="customer-wrap">
      <div class="customer-topbar">${langToggle(l, next)}</div>
      ${statusCardSection(shop, order, l)}
    </div>
  </main>`
  });
};

const bellSvg = () => `
  <svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/>
    <path d="M10 21h4"/>
  </svg>`;

const customerNotifyPage = (shop, order, { lang = 'ar', next = '/' } = {}) => {
  const l = normalizeLang(lang);
  const name = esc(shopName(shop, l));
  const number = Number(order.display_number);
  return layout({
    title: ct(l, 'title_order', { number, shop: shopName(shop, l) }),
    manifest: `/s/${encodeURIComponent(shop.slug)}/manifest.webmanifest`,
    theme: themeOf(shop),
    lang: l,
    body: `
  <main class="customer-shell">
    <div class="customer-wrap">
      <div class="customer-topbar">${langToggle(l, next)}</div>
      <section class="status-card notify-card" id="notifyStep" data-token="${esc(order.token)}">
        <div class="status-head">
          ${customerBrand(shop)}
          <span class="shop-chip">${name}</span>
        </div>
        ${hsWave()}

        <div class="notify-badge">${bellSvg()}</div>
        <h1 class="notify-title">${ct(l, 'notify_h1')}</h1>
        <p class="notify-lead">${ct(l, 'notify_lead', { number })}</p>

        <ul class="notify-list">
          <li>${ct(l, 'notify_li1')}</li>
          <li>${ct(l, 'notify_li2')}</li>
          <li>${ct(l, 'notify_li3')}</li>
        </ul>

        <button type="button" class="btn btn--primary btn--block btn--confirm" id="notifyBtn" disabled>${ct(l, 'notify_btn')}</button>
        <noscript><a class="btn btn--secondary btn--block" href="/o/${esc(order.token)}">${ct(l, 'notify_btn')}</a></noscript>
        <p class="hint">${ct(l, 'notify_hint')}</p>
        <p class="notify-tip hidden" data-notify-tip role="status"></p>
        ${poweredLine(shop)}
      </section>

      <div id="statusMount" class="hidden">
        ${statusCardSection(shop, order, l)}
      </div>
    </div>
  </main>`
  });
};

/* ---------- Staff ---------- */

const staffChooserPage = (shops, { lang = 'ar' } = {}) => {
  const l = normalizeLang(lang);
  return layout({
    title: st(l, 'chooser_title'),
    lang: l,
    body: `
  <main class="center-shell staff-chooser-shell">
    <div class="customer-wrap staff-chooser-wrap">
      <div class="customer-topbar">${langToggle(l, '/staff')}</div>
      <section class="customer-card chooser-card">
        ${brand()}
        <h1>${esc(st(l, 'chooser_h1'))}</h1>
        <p class="muted">${esc(st(l, 'chooser_sub'))}</p>
        <div class="shop-choices">
          ${shops.length ? shops.map((shop) => {
            const theme = themeOf(shop);
            const primary = shopName(shop, l);
            const secondary = l === 'en' ? (shop.name_ar || shop.slug) : (shop.name_en || shop.slug);
            const mark = theme.key === 'holysmash'
              ? `<span class="shop-choice-mark shop-choice-mark--logo"><img src="${theme.logoRed}" alt=""></span>`
              : `<span class="shop-choice-mark">${esc((primary || shop.slug || '?').trim().charAt(0))}</span>`;
            return `
            <a class="shop-choice" href="/staff/${esc(encodeURIComponent(shop.slug))}">
              ${mark}
              <span class="shop-choice-text">
                <strong>${esc(primary)}</strong>
                <span class="hint">${esc(secondary)} · ${esc(st(l, 'eta_short', { n: Number(shop.default_eta_min) }))}</span>
              </span>
              <span class="shop-choice-arrow" aria-hidden="true">${l === 'en' ? '›' : '‹'}</span>
            </a>`;
          }).join('') : `<p class="empty">${esc(st(l, 'chooser_empty'))}</p>`}
        </div>
        <p class="hint"><a href="/">${esc(st(l, 'home'))}</a> · <a href="/admin">${esc(st(l, 'admin'))}</a></p>
      </section>
    </div>
  </main>`
  });
};

const staffLoginPage = (shop, { error = null, lang = 'ar' } = {}) => {
  const l = normalizeLang(lang);
  const name = shopName(shop, l);
  return layout({
    title: st(l, 'login_title', { shop: name }),
    manifest: `/staff/${encodeURIComponent(shop.slug)}/manifest.webmanifest`,
    theme: themeOf(shop),
    lang: l,
    body: `
  <main class="center-shell">
    <div class="customer-wrap">
      <div class="customer-topbar">${langToggle(l, `/staff/${shop.slug}`)}</div>
      <section class="customer-card login-card">
        ${customerBrand(shop)}
        ${hsWave()}
        <p class="shop-label">${esc(name)}</p>
        <h1>${esc(st(l, 'login_h1'))}</h1>
        <p class="muted">${esc(st(l, 'login_sub'))}</p>
        ${banner('error', error)}
        <form method="post" action="/staff/${esc(shop.slug)}/login" class="lookup-form">
          <label for="pin">${esc(st(l, 'pin_label'))}</label>
          <input id="pin" name="pin" inputmode="numeric" pattern="[0-9]*"
                 required autofocus autocomplete="off" placeholder="••••" maxlength="8">
          <button class="btn btn--primary btn--block">${esc(st(l, 'login_btn'))}</button>
        </form>
        <p class="hint"><a href="/staff">${esc(st(l, 'change_shop'))}</a> · <a href="/s/${esc(shop.slug)}">${esc(st(l, 'customer_view'))}</a></p>
        ${poweredLine(shop)}
      </section>
    </div>
  </main>`
  });
};

const staffChipClass = (order) => ({
  new: 'chip--preparing',
  preparing: 'chip--preparing',
  ready: 'chip--ready',
  collected: 'chip--collected',
  cancelled: 'chip--danger'
}[order.status] || 'chip--preparing');

const orderCard = (shop, order, lang = 'ar') => {
  const l = normalizeLang(lang);
  const action = nextAction(order.status, l);
  const active = ['new', 'preparing', 'ready'].includes(order.status);
  const undoAllowed = canUndo(order);
  const label = customerStatusLabel(order.status, l);
  return `
  <article class="order-card status-${esc(order.status)}"
           data-order-id="${esc(order.id)}" data-status="${esc(order.status)}">
    <div class="order-top">
      <span class="order-num">#${Number(order.display_number)}</span>
      <div class="order-chips">
        <span class="chip ${staffChipClass(order)}">${esc(label)}</span>
      </div>
    </div>
    <div class="order-meta">
      <span data-elapsed="${esc(order.created_at)}">${elapsed(order.created_at)}</span> · ${esc(st(l, 'eta_short', { n: Number(order.eta_min) }))}
      ${order.rating ? ` · ${esc(st(l, 'rating_short', { rating: Number(order.rating) }))}` : ''}
    </div>
    ${action ? `
      <form method="post" action="/staff/${esc(shop.slug)}/orders/${esc(encodeURIComponent(order.id))}/advance">
        <button class="btn ${action.cls} btn--block btn--staff">${esc(action.label)}</button>
      </form>` : ''}
    ${active ? `
      <div class="order-actions">
        ${undoAllowed ? `
          <form method="post" action="/staff/${esc(shop.slug)}/orders/${esc(encodeURIComponent(order.id))}/undo">
            <button type="submit" class="link-btn">${esc(st(l, 'undo'))}</button>
          </form>` : ''}
        <form method="post" action="/staff/${esc(shop.slug)}/orders/${esc(encodeURIComponent(order.id))}/cancel"
              data-confirm="${esc(st(l, 'cancel_confirm'))}">
          <button type="submit" class="link-btn link-btn--danger">${esc(st(l, 'cancel'))}</button>
        </form>
      </div>` : ''}
  </article>`;
};

const statsHtml = (stats, lang = 'ar') => {
  const l = normalizeLang(lang);
  return `
  <div class="stat"><span>${esc(st(l, 'stat_today'))}</span><strong>${stats.total}</strong></div>
  <div class="stat"><span>${esc(st(l, 'stat_preparing'))}</span><strong>${stats.preparingNow == null ? 0 : stats.preparingNow}</strong></div>
  <div class="stat"><span>${esc(st(l, 'stat_ready_now'))}</span><strong>${stats.readyNow == null ? 0 : stats.readyNow}</strong></div>
  <div class="stat"><span>${esc(st(l, 'stat_avg_prep'))}</span><strong>${esc(fmtMinutes(stats.medianPrep, l))}</strong></div>
  <div class="stat"><span>${esc(st(l, 'stat_on_time'))}</span><strong>${stats.onTimePct == null ? '—' : stats.onTimePct + '%'}</strong></div>
  <div class="stat"><span>${esc(st(l, 'stat_qr'))}</span><strong>${stats.scans}</strong></div>`;
};

function staffBoardSections(shop, orders, stats, lang = 'ar') {
  const l = normalizeLang(lang);
  const byNumber = (a, b) => Number(a.display_number) - Number(b.display_number);
  const preparing = orders.filter((o) => ['new', 'preparing'].includes(o.status)).sort(byNumber);
  const ready = orders.filter((o) => o.status === 'ready').sort(byNumber);
  const done = orders
    .filter((o) => ['collected', 'cancelled'].includes(o.status))
    .sort((a, b) => Date.parse(b.cancelled_at || b.collected_at || b.created_at) - Date.parse(a.cancelled_at || a.collected_at || a.created_at));

  const cards = (list, emptyText) =>
    list.length ? list.map((o) => orderCard(shop, o, l)).join('') : `<p class="empty">${esc(emptyText)}</p>`;

  const doneRows = done.map((o) => `
    <div class="done-row">
      <span>#${Number(o.display_number)}${o.rating ? ` · ${esc(st(l, 'rating_short', { rating: Number(o.rating) }))}` : ''}</span>
      <span class="chip ${staffChipClass(o)}">${esc(customerStatusLabel(o.status, l))}</span>
      <span class="hint">${fmtTime(o.collected_at || o.cancelled_at || o.created_at)}</span>
    </div>`).join('');

  return {
    counts: {
      preparing: preparing.length,
      ready: ready.length,
      done: done.length,
      total: stats.total,
      active: stats.active
    },
    sections: {
      preparing: cards(preparing, st(l, 'empty_preparing')),
      ready: cards(ready, st(l, 'empty_ready')),
      done: doneRows,
      stats: statsHtml(stats, l)
    }
  };
}

const staffBoardPage = (shop, orders, stats, { message = null, error = null, lang = 'ar', version = 0 } = {}) => {
  const l = normalizeLang(lang);
  const fragments = staffBoardSections(shop, orders, stats, l);
  const name = shopName(shop, l);
  return layout({
    title: st(l, 'board_title', { shop: name }),
    manifest: `/staff/${encodeURIComponent(shop.slug)}/manifest.webmanifest`,
    theme: themeOf(shop),
    lang: l,
    body: `
  <header class="app-top app-top--staff">
    <div class="app-top-inner">
      <div class="app-top-identity">
        ${customerBrand(shop)}
        <div class="app-top-meta">
          <span class="shop-label">${esc(name)}</span>
          <span class="conn conn--ok" id="connStatus" aria-live="polite">${esc(st(l, 'connected'))}</span>
        </div>
      </div>
      <div class="app-top-right">
        <button type="button" class="link-btn" id="staffSoundBtn">${esc(st(l, 'sound_off'))}</button>
        <a href="/s/${esc(shop.slug)}" target="_blank" rel="noopener">${esc(st(l, 'customer_view'))}</a>
        <a href="/stand/${esc(shop.slug)}" target="_blank" rel="noopener">${esc(st(l, 'qr_poster'))}</a>
        ${langToggle(l, `/staff/${shop.slug}`, 'lang-toggle--header')}
        <form method="post" action="/staff/${esc(shop.slug)}/logout">
          <button type="submit" class="link-btn">${esc(st(l, 'logout'))}</button>
        </form>
      </div>
    </div>
  </header>

  <main class="staff-shell" id="staffBoard" data-slug="${esc(shop.slug)}" data-board-version="${Number(version) || 0}">
    ${banner('ok', message)}
    ${banner('error', error)}

    <section class="stats-grid" id="statsGrid">${fragments.sections.stats}</section>

    <div class="board-toolbar">
      <div class="mode-banner">
        <strong>${esc(st(l, 'mode_title'))}</strong>
        <span class="hint">${esc(st(l, 'mode_hint'))}</span>
      </div>
    </div>

    <div class="board board--2">
      <section class="board-col">
        <div class="board-head"><h2>${esc(st(l, 'col_preparing'))}</h2><span class="count" id="count-preparing">${fragments.counts.preparing}</span></div>
        <div class="board-cards" id="col-preparing">${fragments.sections.preparing}</div>
      </section>
      <section class="board-col">
        <div class="board-head"><h2>${esc(st(l, 'col_ready'))}</h2><span class="count" id="count-ready">${fragments.counts.ready}</span></div>
        <div class="board-cards" id="col-ready">${fragments.sections.ready}</div>
      </section>
    </div>

    <details class="done-list" id="doneList" ${fragments.counts.done ? '' : 'hidden'}>
      <summary>${esc(st(l, 'done_today'))} <span id="count-done">${fragments.counts.done}</span></summary>
      <div id="doneBody">${fragments.sections.done}</div>
    </details>
    ${poweredLine(shop)}
  </main>`
  });
};

/* ---------- Admin (Arabic + English) ---------- */

const ADMIN_T = {
  title: { ar: 'لوحة الإدارة — DorakQR', en: 'DorakQR admin' },
  edit_title: { ar: 'تعديل {shop} — DorakQR', en: 'Edit {shop} — DorakQR' },
  heading: { ar: 'الإدارة', en: 'Admin' },
  settings: { ar: 'الإعدادات', en: 'Settings' },
  settings_title: { ar: 'الإعدادات — DorakQR', en: 'Settings — DorakQR' },
  close: { ar: 'إغلاق', en: 'Close' },
  home: { ar: 'الرئيسية', en: 'Home' },
  nav_subscriptions: { ar: 'الاشتراكات', en: 'Subscriptions' },
  subscriptions_title: { ar: 'إدارة الاشتراكات — DorakQR', en: 'Subscription manager — DorakQR' },
  subscription_manager: { ar: 'إدارة الاشتراكات', en: 'Subscription manager' },
  subscription_sub: {
    ar: 'تابع خطة كل مطعم، الرسوم الشهرية، حالة الاشتراك وتاريخ التجديد.',
    en: 'Track each restaurant’s plan, monthly fee, subscription status and renewal date.'
  },
  sub_plan: { ar: 'الخطة', en: 'Plan' },
  sub_plan_ph: { ar: 'Starter / Growth / Pro', en: 'Starter / Growth / Pro' },
  sub_status: { ar: 'الحالة', en: 'Status' },
  sub_fee: { ar: 'الرسوم الشهرية (د.أ)', en: 'Monthly fee (JOD)' },
  sub_started: { ar: 'تاريخ البدء', en: 'Start date' },
  sub_renews: { ar: 'تاريخ التجديد', en: 'Renewal date' },
  sub_notes: { ar: 'ملاحظات', en: 'Notes' },
  sub_save: { ar: 'حفظ الاشتراك', en: 'Save subscription' },
  sub_status_trial: { ar: 'تجربة', en: 'Trial' },
  sub_status_active: { ar: 'نشط', en: 'Active' },
  sub_status_paused: { ar: 'متوقف مؤقتاً', en: 'Paused' },
  sub_status_cancelled: { ar: 'ملغي', en: 'Cancelled' },
  sub_active_count: { ar: '{n} اشتراك نشط', en: '{n} active' },
  sub_mrr: { ar: 'الإيراد الشهري: {amount} د.أ', en: 'Monthly revenue: {amount} JOD' },
  sub_empty: { ar: 'أضف محلاً أولاً لتتمكن من إدارة اشتراكه.', en: 'Add a shop first to manage its subscription.' },
  login_h1: { ar: 'لوحة الإدارة', en: 'Admin' },
  login_sub: { ar: 'أدخل كلمة مرور الإدارة للمتابعة.', en: 'Enter the admin password to continue.' },
  password_label: { ar: 'كلمة المرور', en: 'Password' },
  login_btn: { ar: 'دخول', en: 'Log in' },
  logout: { ar: 'خروج', en: 'Log out' },
  back_to_admin: { ar: 'رجوع للإدارة', en: 'Back to admin' },
  all_shops: { ar: 'كل المحلات', en: 'All shops' },
  shops_h1: { ar: 'المحلات', en: 'Shops' },
  base_url_hint: { ar: 'روابط الـQR بتوجّه على {base}', en: 'QR codes point to {base}' },
  add_shop: { ar: 'إضافة محل', en: 'Add a shop' },
  create_shop: { ar: 'إضافة محل جديد', en: 'Create a new shop' },
  create_btn: { ar: 'إضافة المحل', en: 'Create shop' },
  edit_shop: { ar: 'تعديل المحل', en: 'Edit shop' },
  save_changes: { ar: 'حفظ التعديلات', en: 'Save changes' },
  no_shops: { ar: 'ما في محلات بعد — أضف أول محل من النموذج تحت.', en: 'No shops yet — add your first shop with the form below.' },
  name_ar: { ar: 'الاسم بالعربي', en: 'Arabic name' },
  name_en: { ar: 'الاسم بالإنجليزي', en: 'English name' },
  slug: { ar: 'الرابط المختصر (slug)', en: 'Slug' },
  pin: { ar: 'رمز الموظفين (4–8 أرقام)', en: 'Staff PIN (4–8 digits)' },
  pin_keep: { ar: 'اتركه فاضي للإبقاء على الرمز الحالي', en: 'Leave blank to keep' },
  eta: { ar: 'الوقت المتوقع (دقائق)', en: 'Default ETA (minutes)' },
  google_review_url: { ar: 'رابط تقييم Google', en: 'Google review URL' },
  google_review_hint: { ar: 'رابط صفحة المحل على Google Maps أو رابط التقييم.', en: 'Google Maps place page or review link.' },
  theme: { ar: 'ثيم واجهة الزبون', en: 'Customer theme' },
  theme_dorakqr: { ar: 'DorakQR (أزرق / كريمي)', en: 'DorakQR (blue / cream)' },
  theme_holysmash: { ar: 'هولي سماش (أحمر + شعار)', en: 'Holy Smash (red + logo)' },
  stat_orders: { ar: 'طلبات اليوم', en: 'Orders today' },
  stat_preparing: { ar: 'قيد التحضير', en: 'Preparing' },
  stat_ready: { ar: 'جاهز الآن', en: 'Ready now' },
  stat_collected: { ar: 'تم التسليم', en: 'Collected' },
  stat_scans: { ar: 'مسحات QR', en: 'QR scans' },
  eta_short: { ar: 'ETA {n} د', en: 'ETA {n} min' },
  theme_badge_hs: { ar: 'ثيم هولي سماش', en: 'Holy Smash theme' },
  theme_badge_dq: { ar: 'ثيم DorakQR', en: 'DorakQR theme' },
  review_ok: { ar: 'رابط Google ✓', en: 'Google review ✓' },
  review_missing: { ar: 'بدون رابط Google', en: 'No Google review link' },
  edit: { ar: 'تعديل', en: 'Edit' },
  customer_page: { ar: 'واجهة الزبون', en: 'Customer page' },
  staff_board: { ar: 'لوحة الموظفين', en: 'Staff board' },
  stand_poster: { ar: 'بوستر QR', en: 'Stand poster' },
  download_qr: { ar: 'تنزيل QR', en: 'Download QR' },
  copy_link: { ar: 'نسخ الرابط', en: 'Copy link' },
  copied: { ar: 'تم النسخ ✓', en: 'Copied ✓' },
  delete_shop: { ar: 'حذف المحل', en: 'Delete shop' },
  delete_confirm: {
    ar: 'حذف {shop}؟ بينحذف معه كل الطلبات والإحصائيات وما في رجعة.',
    en: 'Delete {shop}? All its orders and stats will be removed. This cannot be undone.'
  },
  protected_shop: { ar: 'محل التجربة محمي من الحذف', en: 'Pilot shop — protected' },
  qr_alt: { ar: 'رمز QR — {shop}', en: 'QR code — {shop}' },
  daily_log: { ar: 'سجل الأيام', en: 'Daily log' },
  log_title: { ar: 'سجل الأيام — {shop}', en: 'Daily log — {shop}' },
  log_sub: {
    ar: 'اللوحة والطلبات بتتصفّر كل يوم الساعة 4:00 الفجر (بتوقيت عمّان). كل يوم يخلص بينحفظ هون تلقائياً.',
    en: 'Orders and the board reset daily at 4:00 AM (Amman time). Each finished day is saved here automatically.'
  },
  log_date_col: { ar: 'اليوم', en: 'Day' },
  log_orders_col: { ar: 'الطلبات', en: 'Orders' },
  log_collected_col: { ar: 'تم التسليم', en: 'Collected' },
  log_cancelled_col: { ar: 'ملغي', en: 'Cancelled' },
  log_leftover_col: { ar: 'غير مكتملة', en: 'Unfinished' },
  log_scans_col: { ar: 'مسحات QR', en: 'QR scans' },
  log_rating_col: { ar: 'التقييم', en: 'Rating' },
  log_prep_col: { ar: 'متوسط التحضير', en: 'Avg prep' },
  log_ontime_col: { ar: 'على الوقت', en: 'On time' },
  log_empty: {
    ar: 'ما في أيام مؤرشفة بعد — أول ما يخلص اليوم بينحفظ هون تلقائياً.',
    en: 'No archived days yet — the first finished day will appear here automatically.'
  },
  log_live_chip: { ar: 'اليوم · مباشر', en: 'Today · Live' },
  log_day_title: { ar: 'سجل {date} — {shop}', en: 'Daily log {date} — {shop}' },
  log_back_to_log: { ar: 'رجوع للسجل', en: 'Back to log' },
  log_orders_title: { ar: 'طلبات اليوم', en: 'Orders that day' },
  log_order_col: { ar: 'الطلب', en: 'Order' },
  log_status_col: { ar: 'الحالة', en: 'Status' },
  log_eta_col: { ar: 'الوقت المتوقع', en: 'ETA' },
  log_created_col: { ar: 'وقت الطلب', en: 'Created' },
  log_ready_col: { ar: 'جاهز', en: 'Ready' },
  log_collected_at_col: { ar: 'التسليم', en: 'Collected at' },
  log_no_orders: { ar: 'ما في طلبات مسجلة بهذا اليوم.', en: 'No orders recorded on this day.' },
  log_min_unit: { ar: 'د', en: 'min' },
  log_orders_count: { ar: '{n} طلب', en: '{n} orders' },
  sec_password: { ar: 'كلمة مرور الإدارة', en: 'Admin password' },
  password_hint: {
    ar: 'بدّل كلمة مرور لوحة الإدارة (/admin). هذا مش رمز الموظفين — لتغيير رمز الموظفين افتح «تعديل» على المحل وعدّل خانة Staff PIN. لازم تكون 8 أحرف على الأقل.',
    en: 'Changes the password for this admin panel (/admin). This is not the shop’s staff PIN — to change that, open Edit on the shop and change the Staff PIN field. Use at least 8 characters.'
  },
  current_password: { ar: 'كلمة المرور الحالية', en: 'Current password' },
  new_password: { ar: 'كلمة المرور الجديدة', en: 'New password' },
  confirm_password: { ar: 'تأكيد كلمة المرور الجديدة', en: 'Confirm new password' },
  change_password_btn: { ar: 'تغيير كلمة المرور', en: 'Change password' },
  ok_shop_created: { ar: 'تم إنشاء المحل.', en: 'Shop created.' },
  ok_shop_updated: { ar: 'تم تحديث المحل.', en: 'Shop updated.' },
  ok_shop_deleted: { ar: 'تم حذف المحل.', en: 'Shop deleted.' },
  ok_password_changed: { ar: 'تم تغيير كلمة مرور الإدارة.', en: 'Admin password changed.' },
  ok_subscription_updated: { ar: 'تم تحديث الاشتراك.', en: 'Subscription updated.' },
  err_admin: { ar: 'كلمة المرور غلط.', en: 'Wrong password.' },
  err_rate: { ar: 'محاولات كثيرة. جرّب بعد شوي.', en: 'Too many attempts. Try again shortly.' },
  err_server: { ar: 'صار خطأ. جرّب مرة ثانية.', en: 'Something went wrong. Try again.' },
  err_shop: { ar: 'بيانات المحل ناقصة أو رابط Google غير صالح.', en: 'Shop details are incomplete or the Google link is invalid.' },
  err_slug: { ar: 'الرابط المختصر مستخدم أو غير صالح.', en: 'That slug is already used or invalid.' },
  err_protected: { ar: 'هذا المحل محمي ولا يمكن حذفه.', en: 'This shop is protected and cannot be deleted.' },
  err_subscription: { ar: 'بيانات الاشتراك غير صالحة (الحالة، الرسوم، أو التواريخ).', en: 'Subscription details are invalid (status, fee, or dates).' },
  err_password_current: { ar: 'كلمة المرور الحالية غلط.', en: 'Current password is incorrect.' },
  err_password_short: { ar: 'كلمة المرور الجديدة لازم تكون 8 أحرف على الأقل.', en: 'New password must be at least 8 characters.' },
  err_password_match: { ar: 'كلمة المرور الجديدة وتأكيدها مش متطابقين.', en: 'New password and confirmation do not match.' },
  err_not_found: { ar: 'المحل مش موجود.', en: 'Shop not found.' }
};

const ADMIN_CODES = {
  shop_created: 'ok_shop_created',
  shop_updated: 'ok_shop_updated',
  shop_deleted: 'ok_shop_deleted',
  password_changed: 'ok_password_changed',
  subscription_updated: 'ok_subscription_updated',
  subscription: 'err_subscription',
  admin: 'err_admin',
  rate: 'err_rate',
  server: 'err_server',
  shop: 'err_shop',
  slug: 'err_slug',
  protected: 'err_protected',
  password_current: 'err_password_current',
  password_short: 'err_password_short',
  password_match: 'err_password_match',
  not_found: 'err_not_found'
};

const at = (lang, key, vars = null) => {
  const entry = ADMIN_T[key];
  let text = entry ? entry[normalizeLang(lang)] : key;
  if (vars) {
    Object.keys(vars).forEach((name) => {
      text = text.replace(new RegExp(`\\{${name}\\}`, 'g'), String(vars[name]));
    });
  }
  return text;
};

const adminText = (lang, code) => (ADMIN_CODES[code] ? at(lang, ADMIN_CODES[code]) : null);

const fmtLogDate = (dateStr, lang) => {
  const date = new Date(`${dateStr}T12:00:00+03:00`);
  if (Number.isNaN(date.getTime())) return dateStr;
  const locale = normalizeLang(lang) === 'en' ? 'en-GB' : 'ar-JO-u-nu-latn';
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: TZ,
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    }).format(date);
  } catch {
    return dateStr;
  }
};

const logRatingText = (row) => {
  const count = Number(row && row.ratings_count ? row.ratings_count : 0);
  if (!count) return '—';
  return `★ ${(Number(row.rating_sum || 0) / count).toFixed(1)} (${count})`;
};

const logMinutesText = (value, l) => {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return `${Number(value).toFixed(1)} ${at(l, 'log_min_unit')}`;
};

const logPercentText = (value) => (value == null || !Number.isFinite(Number(value)) ? '—' : `${Number(value)}%`);

const adminHeader = (lang, next, actions = '') => {
  const l = normalizeLang(lang);
  return `
  <header class="app-top app-top--admin">
    <div class="app-top-inner">
      ${brand()}
      <div class="app-top-right">
        <span class="shop-label">${esc(at(l, 'heading'))}</span>
        ${actions}
        ${langToggle(l, next, 'lang-toggle--header')}
      </div>
    </div>
  </header>`;
};

const adminNav = (l, active = '') => {
  const link = (key, href, labelKey) => `<a href="${href}"${active === key ? ' class="is-current"' : ''}>${esc(at(l, labelKey))}</a>`;
  return `${link('shops', '/admin', 'shops_h1')}${link('subscriptions', '/admin/subscriptions', 'nav_subscriptions')}${link('settings', '/admin/settings', 'settings')}<form method="post" action="/admin/logout"><button class="link-btn">${esc(at(l, 'logout'))}</button></form>`;
};

const adminSettingsError = (error, code) =>
  error && ['rate', 'password_current', 'password_short', 'password_match'].includes(code) ? banner('error', error) : '';

const adminLoginPage = ({ error = null, lang = 'en' } = {}) => {
  const l = normalizeLang(lang);
  return layout({
    title: at(l, 'title'),
    lang: l,
    body: `
  <main class="center-shell">
    <div class="customer-wrap">
      <div class="customer-topbar">${langToggle(l, '/admin')}</div>
      <section class="customer-card login-card admin-login-card">
        ${brand()}
        <h1>${esc(at(l, 'login_h1'))}</h1>
        <p class="muted">${esc(at(l, 'login_sub'))}</p>
        ${banner('error', error)}
        <form method="post" action="/admin/login" class="admin-login-form">
          <input type="hidden" name="lang" value="${l}">
          <div class="field">
            <label for="password">${esc(at(l, 'password_label'))}</label>
            <input id="password" name="password" type="password" required autofocus autocomplete="current-password">
          </div>
          <button class="btn btn--primary btn--block">${esc(at(l, 'login_btn'))}</button>
        </form>
        <p class="hint"><a href="/">${esc(at(l, 'home'))}</a></p>
      </section>
    </div>
  </main>`
  });
};

const adminShopFields = (shop, l) => {
  const themeValue = shop && shop.theme === 'holysmash' ? 'holysmash' : 'balawait';
  return `
  <div class="field">
    <label for="name_ar">${esc(at(l, 'name_ar'))}</label>
    <input id="name_ar" name="name_ar" dir="auto" required placeholder="هولي سماش برجر" value="${shop ? esc(shop.name_ar) : ''}">
  </div>
  <div class="field">
    <label for="name_en">${esc(at(l, 'name_en'))}</label>
    <input id="name_en" name="name_en" dir="ltr" placeholder="Holy Smash Burger" value="${shop && shop.name_en ? esc(shop.name_en) : ''}">
  </div>
  <div class="field">
    <label for="slug">${esc(at(l, 'slug'))}</label>
    <input id="slug" name="slug" dir="ltr" required pattern="[a-z0-9-]{2,30}" placeholder="holy-smash" value="${shop ? esc(shop.slug) : ''}" ${shop ? 'readonly' : ''}>
  </div>
  <div class="field">
    <label for="pin">${esc(at(l, 'pin'))}</label>
    <input id="pin" name="pin" inputmode="numeric" pattern="[0-9]{4,8}" placeholder="${shop ? esc(at(l, 'pin_keep')) : '1234'}" ${shop ? '' : 'required'} autocomplete="off">
  </div>
  <div class="field">
    <label for="eta">${esc(at(l, 'eta'))}</label>
    <input id="eta" name="eta" type="number" min="1" max="45" value="${shop ? Number(shop.default_eta_min) : 7}">
  </div>
  <div class="field">
    <label for="theme">${esc(at(l, 'theme'))}</label>
    <select id="theme" name="theme">
      <option value="balawait" ${themeValue === 'balawait' ? 'selected' : ''}>${esc(at(l, 'theme_dorakqr'))}</option>
      <option value="holysmash" ${themeValue === 'holysmash' ? 'selected' : ''}>${esc(at(l, 'theme_holysmash'))}</option>
    </select>
  </div>
  <div class="field field--full">
    <label for="google_review_url">${esc(at(l, 'google_review_url'))}</label>
    <input id="google_review_url" name="google_review_url" type="url" dir="ltr" placeholder="https://g.page/r/.../review" value="${shop && shop.google_review_url ? esc(shop.google_review_url) : ''}">
    <span class="hint">${esc(at(l, 'google_review_hint'))}</span>
  </div>`;
};

const subStatusLabel = (l, status) => at(l, `sub_status_${['trial', 'active', 'paused', 'cancelled'].includes(status) ? status : 'trial'}`);

const subChipClass = (status) => ({
  active: 'admin-chip--ok',
  trial: 'admin-chip--dq',
  paused: 'admin-chip--warn',
  cancelled: 'admin-chip--hs'
}[status] || 'admin-chip--dq');

const fmtMoney = (value) => {
  const n = Number(value) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
};

const adminShopCard = (shop, baseUrl, l) => {
  const theme = themeOf(shop);
  const stats = shop.stats || {};
  const slug = shop.slug;
  const isProtected = slug === 'holy-smash';
  const mark = theme.key === 'holysmash'
    ? `<span class="admin-shop-mark admin-shop-mark--logo"><img src="${theme.logoRed}" alt=""></span>`
    : `<span class="admin-shop-mark"><span>D</span></span>`;
  const statItems = [
    [at(l, 'stat_orders'), Number(stats.total || 0)],
    [at(l, 'stat_preparing'), Number(stats.preparingNow || 0)],
    [at(l, 'stat_ready'), Number(stats.readyNow || 0)],
    [at(l, 'stat_collected'), Number(stats.collected || 0)],
    [at(l, 'stat_scans'), Number(stats.scans || 0)]
  ];
  const customerUrl = `${baseUrl}/s/${slug}`;
  // Show the shop's English name as the main heading on the English admin, and Arabic on the Arabic admin.
  const primaryName = l === 'en' && shop.name_en ? shop.name_en : shop.name_ar;
  const secondaryName = l === 'en' ? shop.name_ar : (shop.name_en || '');
  const secondaryDir = l === 'en' ? 'rtl' : 'ltr';
  return `
  <article class="admin-shop-card">
    <div class="admin-shop-main">
      <div class="admin-shop-head">
        ${mark}
        <div class="admin-shop-titles">
          <h2>${esc(primaryName)}</h2>
          ${secondaryName ? `<p class="admin-shop-en"><bdi dir="${secondaryDir}">${esc(secondaryName)}</bdi></p>` : ''}
          <div class="admin-shop-chips">
            <span class="admin-chip admin-chip--slug" dir="ltr">/${esc(slug)}</span>
            <span class="admin-chip">${esc(at(l, 'eta_short', { n: Number(shop.default_eta_min) }))}</span>
            <span class="admin-chip ${theme.key === 'holysmash' ? 'admin-chip--hs' : 'admin-chip--dq'}">${esc(at(l, theme.key === 'holysmash' ? 'theme_badge_hs' : 'theme_badge_dq'))}</span>
            <span class="admin-chip ${shop.google_review_url ? 'admin-chip--ok' : 'admin-chip--warn'}">${esc(at(l, shop.google_review_url ? 'review_ok' : 'review_missing'))}</span>
            ${shop.subscription ? `<span class="admin-chip ${subChipClass(shop.subscription.status)}">${esc(subStatusLabel(l, shop.subscription.status))}${Number(shop.subscription.monthly_fee_jod || 0) > 0 ? ` · ${esc(fmtMoney(shop.subscription.monthly_fee_jod))} JOD` : ''}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="admin-stats">
        ${statItems.map(([label, value]) => `<div class="admin-stat"><span>${esc(label)}</span><strong>${value}</strong></div>`).join('')}
      </div>
      <div class="admin-card-actions">
        <a class="btn btn--primary btn--sm" href="/admin/shops/${esc(encodeURIComponent(shop.id))}/edit">${esc(at(l, 'edit'))}</a>
        <a class="btn btn--secondary btn--sm" href="/s/${esc(encodeURIComponent(slug))}" target="_blank" rel="noopener">${esc(at(l, 'customer_page'))}</a>
        <a class="btn btn--secondary btn--sm" href="/staff/${esc(encodeURIComponent(slug))}" target="_blank" rel="noopener">${esc(at(l, 'staff_board'))}</a>
        <a class="btn btn--secondary btn--sm" href="/stand/${esc(encodeURIComponent(slug))}" target="_blank" rel="noopener">${esc(at(l, 'stand_poster'))}</a>
        <a class="btn btn--secondary btn--sm" href="/admin/shops/${esc(encodeURIComponent(slug))}/log">${esc(at(l, 'daily_log'))}</a>
        <a class="btn btn--secondary btn--sm" href="/admin/qr/${esc(encodeURIComponent(slug))}?download=1">${esc(at(l, 'download_qr'))}</a>
        <button type="button" class="btn btn--ghost btn--sm" data-copy-url="${esc(customerUrl)}" data-copied-label="${esc(at(l, 'copied'))}">${esc(at(l, 'copy_link'))}</button>
        ${isProtected
          ? `<span class="admin-chip admin-chip--protected">${esc(at(l, 'protected_shop'))}</span>`
          : `<form method="post" action="/admin/shops/${esc(encodeURIComponent(shop.id))}/delete" class="admin-inline-form" data-confirm="${esc(at(l, 'delete_confirm', { shop: shop.name_ar }))}">
              <input type="hidden" name="lang" value="${l}">
              <button type="submit" class="btn btn--danger btn--sm">${esc(at(l, 'delete_shop'))}</button>
            </form>`}
      </div>
    </div>
    <div class="admin-qr">
      <img src="/admin/qr/${esc(encodeURIComponent(slug))}" alt="${esc(at(l, 'qr_alt', { shop: shop.name_ar }))}" width="144" height="144" loading="lazy">
      <a class="hint" href="/admin/qr/${esc(encodeURIComponent(slug))}?download=1">${esc(at(l, 'download_qr'))}</a>
    </div>
  </article>`;
};

const adminSubscriptionCard = (shop, l) => {
  const sub = shop.subscription || {};
  const status = ['trial', 'active', 'paused', 'cancelled'].includes(sub.status) ? sub.status : 'trial';
  const primaryName = l === 'en' && shop.name_en ? shop.name_en : shop.name_ar;
  const fee = Number(sub.monthly_fee_jod || 0);
  const statuses = ['trial', 'active', 'paused', 'cancelled'];
  const sfx = encodeURIComponent(shop.slug).replace(/%/g, '_');
  return `
  <article class="sub-card">
    <div class="sub-head">
      <div class="sub-title">
        <strong>${esc(primaryName)}</strong>
        <span class="admin-chip ${subChipClass(status)}">${esc(subStatusLabel(l, status))}</span>
      </div>
      <span class="hint" dir="ltr">/${esc(shop.slug)}</span>
    </div>
    <form method="post" action="/admin/shops/${esc(encodeURIComponent(shop.slug))}/subscription" class="admin-form admin-sub-form">
      <input type="hidden" name="lang" value="${l}">
      <div class="field">
        <label for="sub_plan_${sfx}">${esc(at(l, 'sub_plan'))}</label>
        <input id="sub_plan_${sfx}" name="plan" maxlength="60" value="${esc(sub.plan || '')}" placeholder="${esc(at(l, 'sub_plan_ph'))}">
      </div>
      <div class="field">
        <label for="sub_status_${sfx}">${esc(at(l, 'sub_status'))}</label>
        <select id="sub_status_${sfx}" name="status">
          ${statuses.map((s) => `<option value="${s}" ${s === status ? 'selected' : ''}>${esc(subStatusLabel(l, s))}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="sub_fee_${sfx}">${esc(at(l, 'sub_fee'))}</label>
        <input id="sub_fee_${sfx}" name="fee_jod" type="number" min="0" max="100000" step="0.5" inputmode="decimal" value="${fee}">
      </div>
      <div class="field">
        <label for="sub_started_${sfx}">${esc(at(l, 'sub_started'))}</label>
        <input id="sub_started_${sfx}" name="started_on" type="date" value="${esc(sub.started_on || '')}">
      </div>
      <div class="field">
        <label for="sub_renews_${sfx}">${esc(at(l, 'sub_renews'))}</label>
        <input id="sub_renews_${sfx}" name="renews_on" type="date" value="${esc(sub.renews_on || '')}">
      </div>
      <div class="field">
        <label for="sub_notes_${sfx}">${esc(at(l, 'sub_notes'))}</label>
        <input id="sub_notes_${sfx}" name="notes" maxlength="300" value="${esc(sub.notes || '')}">
      </div>
      <div class="field field--full"><button class="btn btn--primary" type="submit">${esc(at(l, 'sub_save'))}</button></div>
    </form>
  </article>`;
};

const adminPage = (shops, baseUrl, { message = null, error = null, errorCode = '', lang = 'en' } = {}) => {
  const l = normalizeLang(lang);
  const code = String(errorCode || '');
  const createError = error && ['shop', 'slug'].includes(code) ? banner('error', error) : '';
  return layout({
    title: at(l, 'title'),
    lang: l,
    body: `
  ${adminHeader(l, '/admin', adminNav(l, 'shops'))}
  <main class="admin-shell">
    ${banner('ok', message)}
    ${banner('error', error)}
    <div class="admin-hero">
      <div>
        <h1>${esc(at(l, 'shops_h1'))}</h1>
        <p class="muted">${esc(at(l, 'base_url_hint', { base: baseUrl }))}</p>
      </div>
      <button type="button" class="btn btn--primary" data-dialog-open="createShopDialog">+ ${esc(at(l, 'add_shop'))}</button>
    </div>
    <section class="admin-shops" id="shops">
      ${shops.length
        ? shops.map((shop) => adminShopCard(shop, baseUrl, l)).join('')
        : `<div class="panel"><p class="empty">${esc(at(l, 'no_shops'))}</p></div>`}
    </section>
  </main>

  <dialog id="createShopDialog" class="admin-dialog" aria-labelledby="createShopDialogTitle">
    <div class="admin-dialog-head">
      <h1 id="createShopDialogTitle">${esc(at(l, 'create_shop'))}</h1>
      <button type="button" class="admin-dialog-close" data-dialog-close aria-label="${esc(at(l, 'close'))}">×</button>
    </div>
    <div class="admin-dialog-body">
      ${createError}
      <form method="post" action="/admin/shops" class="admin-form">
        <input type="hidden" name="lang" value="${l}">
        ${adminShopFields(null, l)}
        <div class="field field--full"><button class="btn btn--primary" type="submit">${esc(at(l, 'create_btn'))}</button></div>
      </form>
    </div>
  </dialog>`
  });
};

const adminSubscriptionsPage = (shops, { message = null, error = null, errorCode = '', okCode = '', lang = 'en' } = {}) => {
  const l = normalizeLang(lang);
  const code = String(errorCode || '');
  const ok = String(okCode || '');
  const subError = error && ['subscription', 'not_found'].includes(code) ? banner('error', error) : '';
  const subOk = message && ok === 'subscription_updated' ? banner('ok', message) : '';
  const activeSubs = shops.filter((shop) => shop.subscription && shop.subscription.status === 'active');
  const mrr = activeSubs.reduce((sum, shop) => sum + Number(shop.subscription.monthly_fee_jod || 0), 0);
  const summary = activeSubs.length
    ? `<span class="admin-sub-summary">${esc(at(l, 'sub_active_count', { n: activeSubs.length }))} · ${esc(at(l, 'sub_mrr', { amount: fmtMoney(mrr) }))}</span>`
    : '';
  return layout({
    title: at(l, 'subscriptions_title'),
    lang: l,
    body: `
  ${adminHeader(l, '/admin/subscriptions', adminNav(l, 'subscriptions'))}
  <main class="admin-shell">
    <div class="admin-hero">
      <div>
        <h1>${esc(at(l, 'subscription_manager'))}</h1>
        <p class="muted">${esc(at(l, 'subscription_sub'))}</p>
      </div>
      ${summary}
    </div>
    ${subOk}
    ${subError}
    <section class="panel">
      ${shops.length
        ? `<div class="sub-grid">${shops.map((shop) => adminSubscriptionCard(shop, l)).join('')}</div>`
        : `<p class="empty">${esc(at(l, 'sub_empty'))}</p>`}
    </section>
  </main>`
  });
};

const adminSettingsPage = ({ message = null, error = null, errorCode = '', okCode = '', lang = 'en' } = {}) => {
  const l = normalizeLang(lang);
  const code = String(errorCode || '');
  const ok = String(okCode || '');
  const settingsError = adminSettingsError(error, code);
  const settingsOk = message && ok === 'password_changed' ? banner('ok', message) : '';
  return layout({
    title: at(l, 'settings_title'),
    lang: l,
    body: `
  ${adminHeader(l, '/admin/settings', adminNav(l, 'settings'))}
  <main class="admin-shell admin-shell--narrow">
    <div class="admin-hero">
      <div>
        <h1>${esc(at(l, 'settings'))}</h1>
        <p class="muted">${esc(at(l, 'sec_password'))}</p>
      </div>
    </div>
    ${settingsOk}
    ${settingsError}
    <section class="panel">
      <h2 class="admin-settings-title">${esc(at(l, 'sec_password'))}</h2>
      <p class="hint admin-settings-hint">${esc(at(l, 'password_hint'))}</p>
      <form method="post" action="/admin/settings/password" class="admin-form admin-form--stack">
        <input type="hidden" name="lang" value="${l}">
        <div class="field">
          <label for="current_password">${esc(at(l, 'current_password'))}</label>
          <input id="current_password" name="current_password" type="password" required autocomplete="current-password">
        </div>
        <div class="field">
          <label for="new_password">${esc(at(l, 'new_password'))}</label>
          <input id="new_password" name="new_password" type="password" required minlength="8" maxlength="200" autocomplete="new-password">
        </div>
        <div class="field">
          <label for="confirm_password">${esc(at(l, 'confirm_password'))}</label>
          <input id="confirm_password" name="confirm_password" type="password" required minlength="8" maxlength="200" autocomplete="new-password">
        </div>
        <div class="field field--full"><button class="btn btn--primary" type="submit">${esc(at(l, 'change_password_btn'))}</button></div>
      </form>
    </section>
  </main>`
  });
};

const adminEditShopPage = (shop, { message = null, error = null, lang = 'en' } = {}) => {
  const l = normalizeLang(lang);
  const editPath = `/admin/shops/${encodeURIComponent(shop.id)}/edit`;
  return layout({
    title: at(l, 'edit_title', { shop: shopName(shop, l) }),
    lang: l,
    body: `
  ${adminHeader(l, editPath, `<a href="/admin">${esc(at(l, 'back_to_admin'))}</a><form method="post" action="/admin/logout"><button class="link-btn">${esc(at(l, 'logout'))}</button></form>`)}
  <main class="admin-shell admin-shell--narrow">
    ${banner('ok', message)}
    ${banner('error', error)}
    <section class="panel">
      <div class="panel-head">
        <div>
          <h1>${esc(at(l, 'edit_shop'))}</h1>
          <p class="hint">${esc(shop.name_ar)}${shop.name_en ? ` · ${esc(shop.name_en)}` : ''}</p>
        </div>
        <a class="link-btn" href="/admin">${esc(at(l, 'all_shops'))}</a>
      </div>
      <form method="post" action="/admin/shops/${esc(encodeURIComponent(shop.id))}" class="admin-form">
        <input type="hidden" name="lang" value="${l}">
        ${adminShopFields(shop, l)}
        <div class="field field--full"><button class="btn btn--primary" type="submit">${esc(at(l, 'save_changes'))}</button></div>
      </form>
    </section>
  </main>`
  });
};

const adminDailyLogPage = (shop, logs = [], { today = '', live = null, lang = 'en' } = {}) => {
  const l = normalizeLang(lang);
  const logPath = `/admin/shops/${encodeURIComponent(shop.slug)}/log`;
  const closedRows = logs.filter((row) => row.business_date !== today);
  const renderRow = (row, isToday) => {
    const day = row.business_date;
    const dayUrl = `${logPath}/${encodeURIComponent(day)}`;
    return `
      <tr class="${isToday ? 'is-today' : ''}">
        <td>
          <a href="${esc(dayUrl)}">${esc(fmtLogDate(day, l))}</a>
          ${isToday ? `<span class="admin-chip admin-chip--live">${esc(at(l, 'log_live_chip'))}</span>` : ''}
        </td>
        <td class="num">${Number(row.total || 0)}</td>
        <td class="num">${Number(row.collected || 0)}</td>
        <td class="num">${Number(row.cancelled || 0)}</td>
        <td class="num ${Number(row.leftover || 0) > 0 ? 'is-warn' : ''}">${Number(row.leftover || 0)}</td>
        <td class="num">${Number(row.scans || 0)}</td>
        <td class="num">${esc(logRatingText(row))}</td>
        <td class="num">${esc(logMinutesText(row.median_prep_min, l))}</td>
        <td class="num">${esc(logPercentText(row.on_time_pct))}</td>
      </tr>`;
  };
  const todayRow = { ...(live || {}), business_date: today };
  return layout({
    title: at(l, 'log_title', { shop: shopName(shop, l) }),
    lang: l,
    body: `
  ${adminHeader(l, logPath, `<a href="/admin">${esc(at(l, 'back_to_admin'))}</a><form method="post" action="/admin/logout"><button class="link-btn">${esc(at(l, 'logout'))}</button></form>`)}
  <main class="admin-shell admin-shell--narrow">
    <div class="admin-hero">
      <div>
        <h1>${esc(at(l, 'daily_log'))} — ${esc(shopName(shop, l))}</h1>
        <p class="muted">${esc(at(l, 'log_sub'))}</p>
      </div>
      <a class="btn btn--secondary" href="/admin">${esc(at(l, 'back_to_admin'))}</a>
    </div>
    <section class="panel">
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>${esc(at(l, 'log_date_col'))}</th>
              <th>${esc(at(l, 'log_orders_col'))}</th>
              <th>${esc(at(l, 'log_collected_col'))}</th>
              <th>${esc(at(l, 'log_cancelled_col'))}</th>
              <th>${esc(at(l, 'log_leftover_col'))}</th>
              <th>${esc(at(l, 'log_scans_col'))}</th>
              <th>${esc(at(l, 'log_rating_col'))}</th>
              <th>${esc(at(l, 'log_prep_col'))}</th>
              <th>${esc(at(l, 'log_ontime_col'))}</th>
            </tr>
          </thead>
          <tbody>
            ${today ? renderRow(todayRow, true) : ''}
            ${closedRows.map((row) => renderRow(row, false)).join('')}
          </tbody>
        </table>
      </div>
      ${closedRows.length === 0 ? `<p class="hint admin-log-empty">${esc(at(l, 'log_empty'))}</p>` : ''}
    </section>
  </main>`
  });
};

const adminDailyLogDetailPage = (shop, date, summary = {}, orders = [], { lang = 'en' } = {}) => {
  const l = normalizeLang(lang);
  const logPath = `/admin/shops/${encodeURIComponent(shop.slug)}/log`;
  const dateUrl = `${logPath}/${encodeURIComponent(date)}`;
  const cards = [
    [at(l, 'log_orders_col'), String(Number(summary.total || 0))],
    [at(l, 'log_collected_col'), String(Number(summary.collected || 0))],
    [at(l, 'log_cancelled_col'), String(Number(summary.cancelled || 0))],
    [at(l, 'log_leftover_col'), String(Number(summary.leftover || 0))],
    [at(l, 'log_scans_col'), String(Number(summary.scans || 0))],
    [at(l, 'log_rating_col'), logRatingText(summary)],
    [at(l, 'log_prep_col'), logMinutesText(summary.median_prep_min, l)],
    [at(l, 'log_ontime_col'), logPercentText(summary.on_time_pct)]
  ];
  return layout({
    title: at(l, 'log_day_title', { date: fmtLogDate(date, l), shop: shopName(shop, l) }),
    lang: l,
    body: `
  ${adminHeader(l, dateUrl, `<a href="${esc(logPath)}">${esc(at(l, 'log_back_to_log'))}</a><form method="post" action="/admin/logout"><button class="link-btn">${esc(at(l, 'logout'))}</button></form>`)}
  <main class="admin-shell admin-shell--narrow">
    <div class="admin-hero">
      <div>
        <h1>${esc(at(l, 'daily_log'))} — ${esc(fmtLogDate(date, l))}</h1>
        <p class="muted">${esc(shopName(shop, l))}</p>
      </div>
      <a class="btn btn--secondary" href="${esc(logPath)}">${esc(at(l, 'log_back_to_log'))}</a>
    </div>
    <section class="panel">
      <div class="admin-day-grid">
        ${cards.map(([label, value]) => `<div class="admin-stat"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('')}
      </div>
      <div class="panel-head">
        <h1>${esc(at(l, 'log_orders_title'))}</h1>
        <span class="hint">${esc(at(l, 'log_orders_count', { n: orders.length }))}</span>
      </div>
      ${orders.length ? `
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>${esc(at(l, 'log_order_col'))}</th>
              <th>${esc(at(l, 'log_status_col'))}</th>
              <th>${esc(at(l, 'log_rating_col'))}</th>
              <th>${esc(at(l, 'log_eta_col'))}</th>
              <th>${esc(at(l, 'log_created_col'))}</th>
              <th>${esc(at(l, 'log_ready_col'))}</th>
              <th>${esc(at(l, 'log_collected_at_col'))}</th>
            </tr>
          </thead>
          <tbody>
            ${orders.map((o) => `
              <tr>
                <td class="num"><strong>#${Number(o.display_number)}</strong></td>
                <td>${esc(customerStatusLabel(o.status, l))}</td>
                <td class="num">${o.rating ? `★ ${Number(o.rating)}` : '—'}</td>
                <td class="num">${Number(o.eta_min)} ${esc(at(l, 'log_min_unit'))}</td>
                <td class="num">${esc(fmtTime(o.created_at))}</td>
                <td class="num">${o.ready_at ? esc(fmtTime(o.ready_at)) : '—'}</td>
                <td class="num">${o.collected_at ? esc(fmtTime(o.collected_at)) : '—'}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>` : `<p class="empty">${esc(at(l, 'log_no_orders'))}</p>`}
    </section>
  </main>`
  });
};

/* ---------- Stand / home / 404 ---------- */

const standPage = (shop, qrSvg) => {
  const theme = themeOf(shop);
  if (theme.key === 'holysmash') {
    return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>QR stand — ${esc(shop.name_ar)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Anton&family=Archivo:wght@500;600;700;800&family=Cairo:wght@500;600;700;800;900&display=swap" rel="stylesheet">
  <style>
    @page { size: A6; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; background: #F2E7DA; font-family: 'Cairo', 'Archivo', sans-serif; color: #2A1416; }
    .stand { width: 105mm; height: 148mm; margin: 0 auto; background: #FBF6EE; display: flex; flex-direction: column; overflow: hidden; }
    .band { background: #9D2235; padding: 5mm 5mm 4.2mm; display: flex; align-items: center; justify-content: center; }
    .band img { display: block; height: 18mm; width: auto; max-width: 78%; object-fit: contain; }
    .wave { color: #9D2235; background: #FBF6EE; height: 4.4mm; display: block; flex: none; }
    .wave svg { display: block; width: 100%; height: 100%; }
    .body { flex: 1; padding: 2.2mm 8mm 4mm; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 1.5mm; }
    .body h1 { font-family: 'Cairo', sans-serif; font-weight: 900; font-size: 21pt; line-height: 1.22; margin: 0; color: #2A1416; }
    .body p { margin: 0; font-size: 8.8pt; font-weight: 500; color: #6E4B4E; line-height: 1.5; }
    .qr { width: 53mm; height: 53mm; background: #FFFFFF; border: 0.6mm solid #2A1416; border-radius: 2.2mm; padding: 2.2mm; margin: 2.6mm 0 2mm; box-shadow: 0 1.2mm 0 rgba(42, 20, 22, .12); }
    .qr svg { width: 100%; height: 100%; display: block; }
    .chip { display: inline-block; font-size: 8pt; font-weight: 800; color: #9D2235; border: 0.45mm solid #9D2235; border-radius: 99px; padding: 0.9mm 4mm; line-height: 1.6; }
    .foot { border-top: 0.4mm solid #E8D9CC; padding: 2mm 4mm 2.4mm; text-align: center; font-size: 6.8pt; font-weight: 600; color: #6E4B4E; letter-spacing: .02em; }
    .foot bdi { font-family: 'Archivo', sans-serif; }
    .print { position: fixed; top: 10px; left: 10px; padding: 8px 12px; border-radius: 8px; border: 0; background: #9D2235; color: #FFFFFF; font-family: 'Cairo', sans-serif; font-weight: 700; cursor: pointer; }
    @media print { .print { display: none; } body { background: #fff; } }
  </style>
</head>
<body>
  <button class="print" onclick="window.print()">طباعة</button>
  <div class="stand">
    <div class="band">
      <img src="${theme.logoWhite}" alt="${esc(shop.name_en || shop.name_ar)}">
    </div>
    <div class="wave" aria-hidden="true">
      <svg viewBox="0 0 300 12" preserveAspectRatio="none"><path d="M0 6 Q 12.5 0 25 6 T 50 6 T 75 6 T 100 6 T 125 6 T 150 6 T 175 6 T 200 6 T 225 6 T 250 6 T 275 6 T 300 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>
    </div>
    <div class="body">
      <h1>امسح وتابع طلبك</h1>
      <p>اكتب رقم طلبك، واعرف وقت الجهوزية — ومننبّهك لما يجهز.</p>
      <div class="qr">${qrSvg}</div>
      <span class="chip">بدون تطبيق</span>
    </div>
    <div class="foot">${esc(shop.name_ar)} · <bdi dir="ltr">Powered by DorakQR</bdi></div>
  </div>
</body>
</html>`;
  }
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>QR stand — ${esc(shop.name_ar)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@400..800&family=Baloo+Bhaijaan+2:wght@400..800&family=Cairo:wght@400;500;600;700&family=Fraunces:opsz,wght@9..144,400..700&display=swap" rel="stylesheet">
  <style>
    @page { size: A6; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; background: #EFE3C4; font-family: 'Cairo', sans-serif; color: #42302D; }
    .stand { width: 105mm; height: 148mm; margin: 0 auto; background: #FBF3E2; display: flex; flex-direction: column; overflow: hidden; }
    .band { background: #2F5E8E; color: #FBF3E2; padding: 5mm; display: flex; align-items: center; justify-content: center; gap: 3mm; }
    .band svg { width: 12mm; height: 12mm; }
    .band b { font-family: 'Baloo 2', sans-serif; font-size: 20pt; font-weight: 800; letter-spacing: -.02em; }
    .body { flex: 1; padding: 6mm 8mm; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 2mm; }
    h1 { font-family: 'Baloo Bhaijaan 2', sans-serif; font-size: 21pt; margin: 0; line-height: 1.2; }
    p { margin: 0; font-size: 9pt; color: #7A5C4A; }
    .qr { width: 52mm; height: 52mm; background: #fff; border: 0.4mm solid #D8C3A5; padding: 2mm; margin: 3mm 0 2mm; }
    .qr svg { width: 100%; height: 100%; display: block; }
    .chip { font-size: 8pt; font-weight: 700; color: #2F5E8E; border: 0.4mm solid #2F5E8E; border-radius: 99px; padding: 1mm 3mm; }
    .foot { border-top: 0.4mm solid #D8C3A5; padding: 2mm; text-align: center; font-size: 7pt; color: #7A5C4A; letter-spacing: .06em; }
    .print { position: fixed; top: 10px; left: 10px; padding: 8px 12px; border-radius: 8px; border: 1px solid #42302D; background: #F1C166; font-family: 'Cairo'; cursor: pointer; }
    @media print { .print { display: none; } body { background: #fff; } }
  </style>
</head>
<body>
  <button class="print" onclick="window.print()">طباعة</button>
  <div class="stand">
    <div class="band">
      ${markSvg()}
      <b>DorakQR</b>
    </div>
    <div class="body">
      <h1>امسح وتابع طلبك</h1>
      <p>اكتب رقم طلبك، واعرف وقت الجهوزية — ومننبّهك لما يجهز.</p>
      <div class="qr">${qrSvg}</div>
      <span class="chip">بدون تطبيق</span>
    </div>
    <div class="foot">${esc(shop.name_ar)} · DORAKQR · دورك</div>
  </div>
</body>
</html>`;
};

const homePage = () => layout({
  title: 'DorakQR',
  body: `
  <main class="center-shell">
    <section class="customer-card">
      ${brand()}
      <h1>DorakQR</h1>
      <p class="muted">QR order tracking and pickup alerts for Holy Smash Burger.</p>
      <div class="home-links">
        <a class="btn btn--primary" href="/s/holy-smash">Customer QR</a>
        <a class="btn btn--secondary" href="/staff/holy-smash">Staff board</a>
        <a class="btn btn--secondary" href="/admin">Admin</a>
      </div>
      <p class="hint">Customer page: /s/holy-smash</p>
    </section>
  </main>`
});

const notFoundPage = () => layout({
  title: 'Not found — DorakQR',
  body: `
  <main class="center-shell">
    <section class="customer-card">
      ${brand()}
      <h1>ما لقينا الصفحة</h1>
      <p class="muted">تأكد من الرابط أو ارجع لواجهة الزبون.</p>
      <a class="btn btn--primary" href="/">الرئيسية</a>
    </section>
  </main>`
});

module.exports = {
  esc,
  fmtTime,
  fmtDate,
  elapsed,
  fmtMinutes,
  customerStatusLabel,
  normalizeLang,
  customerErrorMessage,
  ct,
  staffText,
  markSvg,
  THEMES,
  themeOf,
  layout,
  customerLookupPage,
  customerNotifyPage,
  customerStatusPage,
  staffChooserPage,
  staffLoginPage,
  staffBoardPage,
  staffBoardSections,
  orderCard,
  adminText,
  adminLoginPage,
  adminPage,
  adminSubscriptionsPage,
  adminSettingsPage,
  adminEditShopPage,
  adminDailyLogPage,
  adminDailyLogDetailPage,
  standPage,
  homePage,
  notFoundPage
};
