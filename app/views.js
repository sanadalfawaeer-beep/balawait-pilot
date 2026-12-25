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

const fmtMinutes = (value) => {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  return n < 10 ? `${n.toFixed(1)} د` : `${Math.round(n)} د`;
};

const customerStatusLabel = (status) => ({
  new: 'قيد التحضير',
  preparing: 'قيد التحضير',
  ready: 'جاهز',
  collected: 'تم التسليم',
  cancelled: 'ملغي'
}[status] || status);

const nextAction = (status) => ({
  new: { label: 'ابدأ التحضير', cls: 'btn--primary' },
  preparing: { label: 'جاهز', cls: 'btn--accent' },
  ready: { label: 'تم التسليم', cls: 'btn--success' }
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
    <text x="32" y="50" text-anchor="middle" font-family="Fraunces, Georgia, serif"
          font-weight="600" font-size="60" fill="#FBF3E2">B</text>
    <ellipse cx="36" cy="24" rx="8.5" ry="11" transform="rotate(-20 36 24)" fill="#2F5E8E"/>
    <path d="M34 16 C38 20 32 28 36 32" fill="none" stroke="#FBF3E2"
          stroke-width="1.4" stroke-linecap="round"/>
    <circle cx="47" cy="14" r="1.8" fill="#F1C166"/>
  </svg>`;

const brand = () => `
  <div class="brand">
    ${markSvg()}
    <span>
      <span class="wordmark">BALAWAIT</span>
      <span class="wordmark-ar" lang="ar" dir="rtl">بلا انتظار</span>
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
    appTitle: 'BalaWait'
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
  themeOf(shop).key === 'holysmash' ? '<p class="powered">Powered by BalaWait</p>' : '';

const layout = ({ title, body, scripts = true, manifest = '/manifest.webmanifest', theme = null }) => {
  const t = theme || THEMES.balawait;
  return `<!doctype html>
<html lang="ar" dir="rtl">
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

const customerLookupPage = (shop, { error = null } = {}) => layout({
  title: `تابع طلبك — ${shop.name_ar}`,
  manifest: `/s/${encodeURIComponent(shop.slug)}/manifest.webmanifest`,
  theme: themeOf(shop),
  body: `
  <main class="customer-shell">
    <section class="customer-card lookup-card">
      ${customerBrand(shop)}
      ${hsWave()}
      <p class="shop-label">${esc(shop.name_ar)}</p>
      <h1>تابع طلبك</h1>
      <p class="muted">أدخل رقم الطلب اللي على الفاتورة أو الكوب.</p>
      ${banner('error', error)}
      <form method="post" action="/s/${esc(shop.slug)}" class="lookup-form">
        <label for="number">رقم الطلب</label>
        <input id="number" name="number" inputmode="numeric" pattern="[0-9]*"
               required autofocus autocomplete="off" placeholder="12" maxlength="4">
        <button class="btn btn--primary btn--block">تابع طلبي</button>
      </form>
      <p class="hint">بدون تطبيق · بدون حساب</p>
      ${poweredLine(shop)}
    </section>
  </main>`
});

const readyCopy = (order) => {
  if (order.status === 'cancelled') {
    return {
      check: '!',
      title: 'تم إلغاء الطلب',
      sub: 'احكي مع الموظف إذا في أي سؤال'
    };
  }
  return {
    check: '✓',
    title: 'طلبك جاهز',
    sub: 'تفضل عالكاونتر — منستناك'
  };
};

const statusCardSection = (shop, order) => {
  const isReady = order.status === 'ready';
  const isCollected = order.status === 'collected';
  const isCancelled = order.status === 'cancelled';
  const ready = readyCopy(order);
  const reviewUrl = shop.google_review_url || '';
  return `
    <section class="status-card ${isReady ? 'is-ready' : ''} ${isCollected ? 'is-collected' : ''} ${isCancelled ? 'is-cancelled' : ''}"
             id="orderStatus"
             data-token="${esc(order.token)}"
             data-status="${esc(order.status)}"
             data-display-number="${Number(order.display_number)}"
             data-eta-min="${Number(order.eta_min)}"
             data-created="${esc(order.created_at)}"
             data-ready-at="${esc(readyAtIso(order))}"
             data-rating="${order.rating ? Number(order.rating) : 0}"
             data-review-url="${esc(reviewUrl)}"
             data-shop-name="${esc(shop.name_ar)}">
      <div class="status-head">
        ${customerBrand(shop)}
        <span class="shop-chip">${esc(shop.name_ar)}</span>
      </div>
      ${hsWave()}

      <div id="activePanel" class="active-panel">
        <div class="order-number">#${Number(order.display_number)}</div>
        <div class="status-label" data-status-label>${customerStatusLabel(order.status)}</div>
        <div class="eta-box eta-box--primary">
          <span class="eta-label">الوقت المتوقع</span>
          <strong class="eta-value" data-eta-value>~${Number(order.eta_min)} دقائق</strong>
          <span class="eta-hint" data-ready-by>جاهز حوالي ${readyBy(order)}</span>
        </div>
        <div class="notify-state" id="notifyState">أبقِ هذه الصفحة مفتوحة ليصلك التنبيه</div>
        <button type="button" class="btn btn--secondary btn--block hidden" id="enableNotifyBtn">تفعيل التنبيهات</button>
        <p class="hint">بدون تطبيق · بدون حساب</p>
      </div>

      <div id="readyPanel" class="ready-panel">
        <div class="ready-check">${ready.check}</div>
        <h2 id="readyTitle">${ready.title}</h2>
        <div class="ready-number">#${Number(order.display_number)}</div>
        <p id="readySub">${ready.sub}</p>
        ${isCancelled ? '' : `
          <p class="hint">أظهر هذه الشاشة عند الكاشير</p>
          <button type="button" class="btn btn--secondary btn--block ready-rate-btn" id="collectedBtn">استلمت طلبي — قيّم تجربتك</button>`}
      </div>

      <div id="ratingPanel" class="rating-panel">
        <div class="rating-badge" aria-hidden="true">★</div>
        <h2 id="ratingTitle">كيف كانت تجربتك؟</h2>
        <p id="ratingSub">قيّم تجربتك في ${esc(shop.name_ar)} — رأيك يفرق.</p>
        <div class="stars" id="stars" role="group" aria-label="التقييم من 1 إلى 5">
          ${[1, 2, 3, 4, 5].map((n) => `
            <button type="button" class="star" data-rating="${n}" aria-label="${n} من 5">★</button>`).join('')}
        </div>
        <p class="rating-thanks hidden" id="ratingThanks">شكراً لتقييمك!</p>
        <p class="hint" id="ratingHint">${reviewUrl ? 'بعد التقييم رح نوديك على صفحة المحل على جوجل' : ''}</p>
        ${reviewUrl ? `<a class="btn btn--secondary btn--block hidden" id="reviewLink" href="${esc(reviewUrl)}" target="_blank" rel="noopener">افتح صفحة جوجل</a>` : ''}
      </div>
      ${poweredLine(shop)}
    </section>`;
};

const customerStatusPage = (shop, order) => {
  const isReady = order.status === 'ready' || order.status === 'collected';
  const isCollected = order.status === 'collected';
  const isCancelled = order.status === 'cancelled';
  const pageTitle = isCancelled
    ? `تم إلغاء الطلب — ${shop.name_ar}`
    : isCollected
      ? `قيّم تجربتك — ${shop.name_ar}`
      : isReady
        ? `طلبك جاهز — ${shop.name_ar}`
        : `طلبك #${order.display_number} — ${shop.name_ar}`;
  return layout({
    title: pageTitle,
    manifest: `/s/${encodeURIComponent(shop.slug)}/manifest.webmanifest`,
    theme: themeOf(shop),
    body: `
  <main class="customer-shell">
    ${statusCardSection(shop, order)}
  </main>`
  });
};

const bellSvg = () => `
  <svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/>
    <path d="M10 21h4"/>
  </svg>`;

const customerNotifyPage = (shop, order) => layout({
  title: `طلب #${Number(order.display_number)} — ${shop.name_ar}`,
  manifest: `/s/${encodeURIComponent(shop.slug)}/manifest.webmanifest`,
  theme: themeOf(shop),
  body: `
  <main class="customer-shell">
    <section class="status-card notify-card" id="notifyStep" data-token="${esc(order.token)}">
      <div class="status-head">
        ${customerBrand(shop)}
        <span class="shop-chip">${esc(shop.name_ar)}</span>
      </div>
      ${hsWave()}

      <div class="notify-badge">${bellSvg()}</div>
      <h1 class="notify-title">فعّل التنبيهات</h1>
      <p class="notify-lead">خلّينا ننبّهك أول ما طلب <strong>#${Number(order.display_number)}</strong> يجهز.</p>

      <ul class="notify-list">
        <li>بتطلعلك رسالة على الشاشة ولما تكون الصفحة مفتوحة بترن وتهتز.</li>
        <li>الوقت المتوقع للطلب بيظهرلك على طول بعد ما توافق.</li>
        <li>بدون تطبيق وبدون حساب.</li>
      </ul>

      <a class="btn btn--primary btn--block btn--confirm" id="notifyBtn" href="/o/${esc(order.token)}">فعّل التنبيهات</a>
      <p class="notify-error hidden" id="notifyError" role="alert"></p>
      <a class="btn btn--secondary btn--block" id="skipNotifyBtn" href="/o/${esc(order.token)}">مش الآن — كمّل بدون تنبيه</a>
      <p class="hint">تقدر ترجع تفعّل التنبيهات بأي وقت من صفحة الطلب.</p>
      ${poweredLine(shop)}
    </section>

    <div id="statusMount" class="hidden">
      ${statusCardSection(shop, order)}
    </div>
  </main>`
});

/* ---------- Staff ---------- */

const staffChooserPage = (shops) => layout({
  title: 'اختر المحل — BalaWait',
  body: `
  <main class="center-shell staff-chooser-shell">
    <section class="customer-card chooser-card">
      ${brand()}
      <h1>اختر المحل</h1>
      <p class="muted">اختر المطعم أو الكافيه عشان تكمل للوحة الموظفين.</p>
      <div class="shop-choices">
        ${shops.length ? shops.map((shop) => {
          const theme = themeOf(shop);
          const mark = theme.key === 'holysmash'
            ? `<span class="shop-choice-mark shop-choice-mark--logo"><img src="${theme.logoRed}" alt=""></span>`
            : `<span class="shop-choice-mark">${esc((shop.name_ar || shop.slug || '?').trim().charAt(0))}</span>`;
          return `
          <a class="shop-choice" href="/staff/${esc(encodeURIComponent(shop.slug))}">
            ${mark}
            <span class="shop-choice-text">
              <strong>${esc(shop.name_ar)}</strong>
              <span class="hint">${esc(shop.name_en || shop.slug)} · ETA ${Number(shop.default_eta_min)} د</span>
            </span>
            <span class="shop-choice-arrow" aria-hidden="true">‹</span>
          </a>`;
        }).join('') : '<p class="empty">ما في محلات بعد. أضف محل من لوحة الإدارة.</p>'}
      </div>
      <p class="hint"><a href="/">الرئيسية</a> · <a href="/admin">الإدارة</a></p>
    </section>
  </main>`
});

const staffLoginPage = (shop, { error = null } = {}) => layout({
  title: `دخول الموظفين — ${shop.name_ar}`,
  manifest: `/staff/${encodeURIComponent(shop.slug)}/manifest.webmanifest`,
  theme: themeOf(shop),
  body: `
  <main class="center-shell">
    <section class="customer-card login-card">
      ${customerBrand(shop)}
      ${hsWave()}
      <p class="shop-label">${esc(shop.name_ar)}</p>
      <h1>دخول الموظفين</h1>
      <p class="muted">أدخل رمز المحل السري.</p>
      ${banner('error', error)}
      <form method="post" action="/staff/${esc(shop.slug)}/login" class="lookup-form">
        <label for="pin">رمز الدخول</label>
        <input id="pin" name="pin" inputmode="numeric" pattern="[0-9]*"
               required autofocus autocomplete="off" placeholder="••••" maxlength="8">
        <button class="btn btn--primary btn--block">دخول</button>
      </form>
      <p class="hint"><a href="/staff">تغيير المحل</a> · <a href="/s/${esc(shop.slug)}">واجهة الزبون</a></p>
      ${poweredLine(shop)}
    </section>
  </main>`
});

const staffChipClass = (order) => ({
  new: 'chip--preparing',
  preparing: 'chip--preparing',
  ready: 'chip--ready',
  collected: 'chip--collected',
  cancelled: 'chip--danger'
}[order.status] || 'chip--preparing');

const orderCard = (shop, order) => {
  const action = nextAction(order.status);
  const active = ['new', 'preparing', 'ready'].includes(order.status);
  const undoAllowed = canUndo(order);
  const label = customerStatusLabel(order.status);
  return `
  <article class="order-card status-${esc(order.status)}"
           data-order-id="${esc(order.id)}" data-status="${esc(order.status)}">
    <div class="order-top">
      <span class="order-num">#${Number(order.display_number)}</span>
      <div class="order-chips">
        <span class="chip ${staffChipClass(order)}">${label}</span>
      </div>
    </div>
    <div class="order-meta">
      <span data-elapsed="${esc(order.created_at)}">${elapsed(order.created_at)}</span> · ETA ${Number(order.eta_min)} د
      ${order.rating ? ` · تقييم ${Number(order.rating)}/5` : ''}
    </div>
    ${action ? `
      <form method="post" action="/staff/${esc(shop.slug)}/orders/${esc(encodeURIComponent(order.id))}/advance">
        <button class="btn ${action.cls} btn--block btn--staff">${action.label}</button>
      </form>` : ''}
    ${active ? `
      <div class="order-actions">
        ${undoAllowed ? `
          <form method="post" action="/staff/${esc(shop.slug)}/orders/${esc(encodeURIComponent(order.id))}/undo">
            <button type="submit" class="link-btn">تراجع</button>
          </form>` : ''}
        <form method="post" action="/staff/${esc(shop.slug)}/orders/${esc(encodeURIComponent(order.id))}/cancel"
              data-confirm="تلغي هذا الطلب؟">
          <button type="submit" class="link-btn link-btn--danger">إلغاء</button>
        </form>
      </div>` : ''}
  </article>`;
};

const statsHtml = (stats) => `
  <div class="stat"><span>طلبات اليوم</span><strong>${stats.total}</strong></div>
  <div class="stat"><span>قيد التحضير</span><strong>${stats.preparingNow == null ? 0 : stats.preparingNow}</strong></div>
  <div class="stat"><span>جاهز الآن</span><strong>${stats.readyNow == null ? 0 : stats.readyNow}</strong></div>
  <div class="stat"><span>متوسط التحضير</span><strong>${fmtMinutes(stats.medianPrep)}</strong></div>
  <div class="stat"><span>على الوقت</span><strong>${stats.onTimePct == null ? '—' : stats.onTimePct + '%'}</strong></div>
  <div class="stat"><span>مسحات QR</span><strong>${stats.scans}</strong></div>`;

function staffBoardSections(shop, orders, stats) {
  const byNumber = (a, b) => Number(a.display_number) - Number(b.display_number);
  const preparing = orders.filter((o) => ['new', 'preparing'].includes(o.status)).sort(byNumber);
  const ready = orders.filter((o) => o.status === 'ready').sort(byNumber);
  const done = orders
    .filter((o) => ['collected', 'cancelled'].includes(o.status))
    .sort((a, b) => Date.parse(b.cancelled_at || b.collected_at || b.created_at) - Date.parse(a.cancelled_at || a.collected_at || a.created_at));

  const cards = (list, emptyText) =>
    list.length ? list.map((o) => orderCard(shop, o)).join('') : `<p class="empty">${emptyText}</p>`;

  const doneRows = done.map((o) => `
    <div class="done-row">
      <span>#${Number(o.display_number)}${o.rating ? ` · تقييم ${Number(o.rating)}/5` : ''}</span>
      <span class="chip ${staffChipClass(o)}">${customerStatusLabel(o.status)}</span>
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
      preparing: cards(preparing, 'ما في طلبات قيد التحضير. أول ما زبون يمسح الـQR ويكتب رقمه، بيطلع الطلب هون.'),
      ready: cards(ready, 'ما في طلبات جاهزة.'),
      done: doneRows,
      stats: statsHtml(stats)
    }
  };
}

const staffBoardPage = (shop, orders, stats, { message = null, error = null } = {}) => {
  const fragments = staffBoardSections(shop, orders, stats);
  return layout({
    title: `لوحة ${shop.name_ar}`,
    manifest: `/staff/${encodeURIComponent(shop.slug)}/manifest.webmanifest`,
    theme: themeOf(shop),
    body: `
  <header class="app-top">
    <div class="app-top-inner">
      ${customerBrand(shop)}
      <div class="app-top-right">
        <span class="shop-label">${esc(shop.name_ar)}</span>
        <span class="conn conn--ok" id="connStatus" aria-live="polite">متصل</span>
        <button type="button" class="link-btn" id="staffSoundBtn">تنبيه صوتي</button>
        <a href="/s/${esc(shop.slug)}" target="_blank" rel="noopener">واجهة الزبون</a>
        <a href="/stand/${esc(shop.slug)}" target="_blank" rel="noopener">بوستر QR</a>
        <form method="post" action="/staff/${esc(shop.slug)}/logout">
          <button type="submit" class="link-btn">خروج</button>
        </form>
      </div>
    </div>
  </header>

  <main class="staff-shell" id="staffBoard" data-slug="${esc(shop.slug)}">
    ${banner('ok', message)}
    ${banner('error', error)}

    <section class="stats-grid" id="statsGrid">${fragments.sections.stats}</section>

    <div class="board-toolbar">
      <div class="mode-banner">
        <strong>الطلبات تظهر لحالها</strong>
        <span class="hint">أول ما الزبون يمسح الـQR ويكتب رقمه، بيطلع الطلب هون. اضغط «جاهز» لما يجهز، و«تم التسليم» لما يستلمه — وبعدها بتطلعله شاشة التقييم.</span>
      </div>
    </div>

    <div class="board board--2">
      <section class="board-col">
        <div class="board-head"><h2>قيد التحضير</h2><span class="count" id="count-preparing">${fragments.counts.preparing}</span></div>
        <div class="board-cards" id="col-preparing">${fragments.sections.preparing}</div>
      </section>
      <section class="board-col">
        <div class="board-head"><h2>جاهز</h2><span class="count" id="count-ready">${fragments.counts.ready}</span></div>
        <div class="board-cards" id="col-ready">${fragments.sections.ready}</div>
      </section>
    </div>

    <details class="done-list" id="doneList" ${fragments.counts.done ? '' : 'hidden'}>
      <summary>خلصت اليوم <span id="count-done">${fragments.counts.done}</span></summary>
      <div id="doneBody">${fragments.sections.done}</div>
    </details>
    ${poweredLine(shop)}
  </main>`
  });
};

/* ---------- Admin ---------- */

const adminLoginPage = ({ error = null } = {}) => layout({
  title: 'BalaWait admin',
  body: `
  <main class="center-shell">
    <section class="customer-card login-card">
      ${brand()}
      <h1>Admin</h1>
      <p class="muted">BalaWait pilot controls.</p>
      ${banner('error', error)}
      <form method="post" action="/admin/login" class="lookup-form">
        <label for="password">Password</label>
        <input id="password" name="password" type="password" required autofocus autocomplete="current-password">
        <button class="btn btn--primary btn--block">Log in</button>
      </form>
    </section>
  </main>`
});

const adminShopFields = (shop = null) => {
  const themeValue = shop && shop.theme === 'holysmash' ? 'holysmash' : 'balawait';
  return `
  <div class="field"><label>Arabic name</label><input name="name_ar" required placeholder="كافيه الرابية" value="${shop ? esc(shop.name_ar) : ''}"></div>
  <div class="field"><label>English name</label><input name="name_en" placeholder="Al Rabieh Café" value="${shop && shop.name_en ? esc(shop.name_en) : ''}"></div>
  <div class="field"><label>Slug</label><input name="slug" required pattern="[a-z0-9-]{2,30}" placeholder="rabieh" value="${shop ? esc(shop.slug) : ''}" ${shop ? 'readonly' : ''}></div>
  <div class="field"><label>PIN (4–8 digits)</label><input name="pin" inputmode="numeric" pattern="[0-9]{4,8}" placeholder="${shop ? 'Leave blank to keep' : '1234'}" ${shop ? '' : 'required'}></div>
  <div class="field"><label>Default ETA (min)</label><input name="eta" type="number" min="1" max="45" value="${shop ? Number(shop.default_eta_min) : 7}"></div>
  <div class="field field--wide">
    <label>Google review URL</label>
    <input name="google_review_url" type="url" dir="ltr" placeholder="https://g.page/r/.../review"
           value="${shop && shop.google_review_url ? esc(shop.google_review_url) : ''}">
  </div>
  <div class="field field--wide">
    <label>Customer theme</label>
    <select name="theme">
      <option value="balawait" ${themeValue === 'balawait' ? 'selected' : ''}>BalaWait (cobalt / cream)</option>
      <option value="holysmash" ${themeValue === 'holysmash' ? 'selected' : ''}>Holy Smash (red / cream + logo)</option>
    </select>
  </div>`;
};

const adminPage = (shops, baseUrl, { message = null, error = null } = {}) => layout({
  title: 'BalaWait admin',
  body: `
  <header class="app-top">
    <div class="app-top-inner">
      ${brand()}
      <div class="app-top-right">
        <span class="shop-label">Admin</span>
        <form method="post" action="/admin/logout"><button class="link-btn">Log out</button></form>
      </div>
    </div>
  </header>
  <main class="admin-shell">
    ${banner('ok', message)}
    ${banner('error', error)}
    <div class="banner banner--info">
      Base URL: <code>${esc(baseUrl)}</code> — QR codes point here. If you are on localhost, open this page via your LAN IP (or set <code>PUBLIC_BASE_URL</code>) before printing.
    </div>

    <section class="panel">
      <div class="panel-head"><h1>Create shop</h1></div>
      <form method="post" action="/admin/shops" class="admin-form">
        ${adminShopFields(null)}
        <button class="btn btn--primary" type="submit">Create shop</button>
      </form>
    </section>

    <section class="panel">
      <div class="panel-head"><h1>Shops</h1><span class="hint">${shops.length}</span></div>
      <div class="shop-list">
        ${shops.map((shop) => `
          <div class="shop-row">
            <div>
              <strong>${esc(shop.name_ar)}</strong>
              <span class="hint">${esc(shop.slug)} · ETA ${Number(shop.default_eta_min)} د · ${shop.theme === 'holysmash' ? 'Holy Smash theme' : 'BalaWait theme'} · ${shop.google_review_url ? 'Google review ✓' : 'no Google review link'}</span>
            </div>
            <div class="shop-links">
              <a href="/admin/shops/${esc(encodeURIComponent(shop.id))}/edit">Edit</a>
              <a href="/s/${esc(shop.slug)}" target="_blank" rel="noopener">Customer</a>
              <a href="/staff/${esc(shop.slug)}" target="_blank" rel="noopener">Staff</a>
              <a href="/stand/${esc(shop.slug)}" target="_blank" rel="noopener">Stand</a>
              <a href="/admin/qr/${esc(shop.slug)}" target="_blank" rel="noopener">QR SVG</a>
            </div>
          </div>`).join('')}
      </div>
    </section>
  </main>`
});

const adminEditShopPage = (shop, { message = null, error = null } = {}) => layout({
  title: `Edit ${shop.name_ar} — BalaWait admin`,
  body: `
  <header class="app-top">
    <div class="app-top-inner">
      ${brand()}
      <div class="app-top-right">
        <span class="shop-label">Admin</span>
        <a href="/admin">Back to admin</a>
        <form method="post" action="/admin/logout"><button class="link-btn">Log out</button></form>
      </div>
    </div>
  </header>
  <main class="admin-shell">
    ${banner('ok', message)}
    ${banner('error', error)}
    <section class="panel">
      <div class="panel-head"><h1>Edit shop — ${esc(shop.name_ar)}</h1><a class="link-btn" href="/admin">All shops</a></div>
      <form method="post" action="/admin/shops/${esc(encodeURIComponent(shop.id))}" class="admin-form">
        ${adminShopFields(shop)}
        <button class="btn btn--primary" type="submit">Save changes</button>
      </form>
    </section>
  </main>`
});

/* ---------- Stand / home / 404 ---------- */

const standPage = (shop, qrSvg) => `<!doctype html>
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
    * { box-sizing: border-box; }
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
      <b>BalaWait</b>
    </div>
    <div class="body">
      <h1>امسح وتابع طلبك</h1>
      <p>اكتب رقم طلبك، واعرف وقت الجهوزية — ومننبّهك لما يجهز.</p>
      <div class="qr">${qrSvg}</div>
      <span class="chip">بدون تطبيق</span>
    </div>
    <div class="foot">${esc(shop.name_ar)} · BALAWAIT · بلا انتظار</div>
  </div>
</body>
</html>`;

const homePage = () => layout({
  title: 'BalaWait app',
  body: `
  <main class="center-shell">
    <section class="customer-card">
      ${brand()}
      <h1>BalaWait app</h1>
      <p class="muted">Customer notification layer for Holy Smash Burger.</p>
      <div class="home-links">
        <a class="btn btn--primary" href="/s/holy-smash">Customer QR</a>
        <a class="btn btn--secondary" href="/staff/holy-smash">Staff board</a>
        <a class="btn btn--secondary" href="/admin">Admin</a>
      </div>
      <p class="hint">Holy Smash PIN: 1234 (change from admin) · Customer page: /s/holy-smash</p>
    </section>
  </main>`
});

const notFoundPage = () => layout({
  title: 'Not found — BalaWait',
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
  adminLoginPage,
  adminPage,
  adminEditShopPage,
  standPage,
  homePage,
  notFoundPage
};
