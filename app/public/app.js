'use strict';

(function () {
  /* ---------- Shared helpers ---------- */

  function makeAudioContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      return new Ctx();
    } catch {
      return null;
    }
  }

  function unlockContext(ctx) {
    if (!ctx) return null;
    try {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch {}
    return ctx;
  }

  function playTone(ctx, freq, delay, duration, gainValue = 0.12) {
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t0 = ctx.currentTime + delay;
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(gainValue, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.03);
  }

  function playCustomerChime(ctx) {
    playTone(ctx, 880, 0, 0.25);
    playTone(ctx, 1174.66, 0.22, 0.35);
    playTone(ctx, 1567.98, 0.48, 0.45);
  }

  function playStaffChime(ctx) {
    playTone(ctx, 660, 0, 0.18, 0.09);
    playTone(ctx, 880, 0.16, 0.24, 0.09);
  }

  function vibrate(pattern) {
    try {
      if (typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
    } catch {}
  }

  function storageGet(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {}
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i += 1) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
  }

  const PAGE_LANG = document.documentElement.lang === 'en' ? 'en' : 'ar';

  const CUSTOMER_JS = {
    ar: {
      enabling: 'جارٍ التفعيل...',
      notify_push: 'التنبيهات مفعّلة ✓ — رح يوصلك إشعار لما يجهز',
      notify_inpage: 'التنبيه شغال وأنت على الصفحة ✓ — أبقِ الصفحة مفتوحة',
      notify_none: 'التنبيهات مش مفعّلة — أبقِ الصفحة مفتوحة أو فعّلها',
      eta_under: 'أقل من دقيقة',
      eta_1: '~دقيقة',
      eta_2: '~دقيقتان',
      eta_many: '~{n} دقائق',
      eta_more: '~{n} دقيقة',
      thanks: 'شكراً لتقييمك!',
      thanks_redirect: 'شكراً لتقييمك! جاري تحويلك لجوجل...',
      status_new: 'قيد التحضير',
      status_preparing: 'قيد التحضير',
      status_ready: 'جاهز',
      status_collected: 'تم التسليم',
      status_cancelled: 'ملغي',
      title_active: 'طلبك #{n} — BalaWait',
      title_ready: '✓ طلبك جاهز — BalaWait',
      title_rating: 'قيّم تجربتك — BalaWait',
      title_cancelled: 'تم إلغاء الطلب — BalaWait',
      ready_title: 'طلبك جاهز',
      ready_sub: 'تفضل عالكاونتر — منستناك',
      collected_title: 'بالهناء والشفاء',
      collected_sub: 'شكراً لزيارتك — قيّم تجربتك',
      cancelled_title: 'تم إلغاء الطلب',
      cancelled_sub: 'احكي مع الموظف إذا في أي سؤال'
    },
    en: {
      enabling: 'Enabling...',
      notify_push: "Notifications are on ✓ — we'll notify you when it's ready",
      notify_inpage: 'Alerts are on while this page is open ✓ — keep it open',
      notify_none: 'Notifications are off — keep this page open or turn them on',
      eta_under: 'under 1 min',
      eta_1: '~1 min',
      eta_2: '~2 min',
      eta_many: '~{n} min',
      eta_more: '~{n} min',
      thanks: 'Thanks for your rating!',
      thanks_redirect: 'Thanks for your rating! Redirecting you to Google Maps...',
      status_new: 'Preparing',
      status_preparing: 'Preparing',
      status_ready: 'Ready',
      status_collected: 'Picked up',
      status_cancelled: 'Cancelled',
      title_active: 'Order #{n} — BalaWait',
      title_ready: '✓ Your order is ready — BalaWait',
      title_rating: 'Rate your visit — BalaWait',
      title_cancelled: 'Order cancelled — BalaWait',
      ready_title: 'Your order is ready',
      ready_sub: "Pick it up at the counter — we're waiting for you",
      collected_title: 'Enjoy your meal',
      collected_sub: 'Thanks for visiting — rate your experience',
      cancelled_title: 'Order cancelled',
      cancelled_sub: 'Please ask the staff if you have any questions'
    }
  };

  function tr(key, vars = null) {
    const table = CUSTOMER_JS[PAGE_LANG] || CUSTOMER_JS.ar;
    let text = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : key;
    if (vars) {
      Object.keys(vars).forEach((name) => {
        text = text.replace(new RegExp(`\\{${name}\\}`, 'g'), String(vars[name]));
      });
    }
    return text;
  }

  function formatEtaMinutes(mins) {
    if (mins <= 0) return tr('eta_under');
    if (mins === 1) return tr('eta_1');
    if (mins === 2) return tr('eta_2');
    if (mins <= 10) return tr('eta_many', { n: mins });
    return tr('eta_more', { n: mins });
  }

  /* ---------- Notifications (Web Push when available, in-page fallback otherwise) ---------- */

  async function requestNotifications(token) {
    // Start audio unlock synchronously inside the tap; do not await before asking permission.
    const ctx = makeAudioContext();
    if (ctx) {
      try {
        ctx.resume().catch(() => {});
      } catch {}
    }

    let pushSubscribed = false;
    try {
      if ('Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window) {
        let permission = Notification.permission;
        if (permission === 'default') permission = await Notification.requestPermission();
        if (permission === 'granted') {
          const registration = await navigator.serviceWorker.register('/sw.js');
          await navigator.serviceWorker.ready;
          const keyRes = await fetch('/api/push/key', { cache: 'no-store' });
          if (keyRes.ok) {
            const keyJson = await keyRes.json();
            if (keyJson && keyJson.publicKey) {
              let subscription = await registration.pushManager.getSubscription();
              if (!subscription) {
                subscription = await registration.pushManager.subscribe({
                  userVisibleOnly: true,
                  applicationServerKey: urlBase64ToUint8Array(keyJson.publicKey)
                });
              }
              const subscriptionJson = typeof subscription.toJSON === 'function'
                ? subscription.toJSON()
                : { endpoint: subscription.endpoint, keys: { p256dh: subscription.getKey('p256dh'), auth: subscription.getKey('auth') } };
              const saveRes = await fetch('/api/push/subscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token, subscription: subscriptionJson })
              });
              pushSubscribed = saveRes.ok;
            }
          }
        }
      }
    } catch (error) {
      console.warn('notifications setup failed', error);
    }

    const mode = pushSubscribed ? 'push' : (ctx ? 'inpage' : 'none');
    storageSet('bw_notify', mode);
    return { mode, audioCtx: ctx, pushSubscribed };
  }

  /* ---------- Notify-confirmation step ---------- */

  function initNotifyPage() {
    const step = document.getElementById('notifyStep');
    const mount = document.getElementById('statusMount');
    const card = document.getElementById('orderStatus');
    const notifyBtn = document.getElementById('notifyBtn');
    if (!step || !mount || !card) return;

    const token = card.dataset.token || step.dataset.token;
    let busy = false;

    function go(result) {
      step.classList.add('hidden');
      mount.classList.remove('hidden');
      try {
        history.replaceState({}, '', `/o/${encodeURIComponent(token)}`);
      } catch {}
      initCustomerStatus(card, {
        token,
        audioCtx: result.audioCtx || null,
        soundEnabled: Boolean(result.audioCtx) || Boolean(result.pushSubscribed),
        notifyMode: result.mode || 'none'
      });
    }

    if (notifyBtn) {
      notifyBtn.addEventListener('click', async (event) => {
        event.preventDefault();
        if (busy) return;
        busy = true;
        notifyBtn.textContent = tr('enabling');
        notifyBtn.classList.add('is-loading');
        try {
          const result = await requestNotifications(token);
          if (result.audioCtx) {
            storageSet('bw_sound', '1');
          }
          go(result);
        } catch (error) {
          console.warn(error);
          go({ mode: 'none', audioCtx: null, pushSubscribed: false });
        }
      });
    }
  }

  /* ---------- Customer status controller ---------- */

  function initCustomerStatus(card, options = {}) {
    const token = options.token || card.dataset.token;
    const initialStatus = card.dataset.status || 'preparing';
    let lastStatus = initialStatus;
    let soundEnabled = options.soundEnabled != null
      ? Boolean(options.soundEnabled)
      : storageGet('bw_sound') === '1';
    let notifyMode = options.notifyMode || storageGet('bw_notify') || (soundEnabled ? 'inpage' : 'none');
    let audioCtx = options.audioCtx || null;
    let pollTimer = null;
    let etaTimer = null;
    let ratingValue = Number(card.dataset.rating || 0);
    let redirecting = false;

    const labels = {
      new: tr('status_preparing'),
      preparing: tr('status_preparing'),
      ready: tr('status_ready'),
      collected: tr('status_collected'),
      cancelled: tr('status_cancelled')
    };

    const statusLabelEl = card.querySelector('[data-status-label]');
    const readyCheck = card.querySelector('.ready-check');
    const readyTitle = card.querySelector('#readyTitle');
    const readySub = card.querySelector('#readySub');
    const readyNumber = card.querySelector('.ready-number');
    const etaValue = card.querySelector('[data-eta-value]');
    const notifyState = card.querySelector('#notifyState');
    const enableNotifyBtn = card.querySelector('#enableNotifyBtn');
    const ratingThanks = card.querySelector('#ratingThanks');
    const ratingHint = card.querySelector('#ratingHint');
    const reviewLink = card.querySelector('#reviewLink');
    const starButtons = Array.from(card.querySelectorAll('.star'));
    const collectedBtn = card.querySelector('#collectedBtn');

    function ensureAudio() {
      if (!audioCtx) audioCtx = makeAudioContext();
      return unlockContext(audioCtx);
    }

    function chime() {
      if (!soundEnabled) return;
      const ctx = ensureAudio();
      if (!ctx) return;
      ctx.resume().then(() => playCustomerChime(ctx)).catch(() => {});
    }

    function notifyReady() {
      chime();
      vibrate([180, 90, 180, 90, 260]);
    }

    function updateNotifyState() {
      if (notifyState) {
        if (notifyMode === 'push') {
          notifyState.textContent = tr('notify_push');
        } else if (notifyMode === 'inpage') {
          notifyState.textContent = tr('notify_inpage');
        } else {
          notifyState.textContent = tr('notify_none');
        }
        notifyState.classList.toggle('is-on', notifyMode !== 'none');
      }
      if (enableNotifyBtn) {
        enableNotifyBtn.classList.toggle('hidden', notifyMode === 'push' || notifyMode === 'inpage');
      }
    }

    if (enableNotifyBtn) {
      enableNotifyBtn.addEventListener('click', async () => {
        enableNotifyBtn.disabled = true;
        const previous = enableNotifyBtn.textContent;
        enableNotifyBtn.textContent = tr('enabling');
        try {
          const result = await requestNotifications(token);
          notifyMode = result.mode;
          if (result.audioCtx) {
            audioCtx = result.audioCtx;
            soundEnabled = true;
            storageSet('bw_sound', '1');
          }
          updateNotifyState();
        } finally {
          enableNotifyBtn.disabled = false;
          enableNotifyBtn.textContent = previous;
        }
      });
    }

    function updateEta() {
      if (!etaValue) return;
      const readyAt = Date.parse(card.dataset.readyAt || '');
      if (!Number.isFinite(readyAt)) return;
      const remainingMs = readyAt - Date.now();
      const mins = Math.max(0, Math.ceil(remainingMs / 60000));
      etaValue.textContent = formatEtaMinutes(mins);
    }

    function paintStars(value) {
      starButtons.forEach((button) => {
        const n = Number(button.dataset.rating);
        button.classList.toggle('is-on', value > 0 && n <= value);
        button.classList.toggle('is-selected', value > 0 && n === value);
        button.setAttribute('aria-pressed', value > 0 && n === value ? 'true' : 'false');
      });
    }

    function resetRatingPanel() {
      paintStars(ratingValue);
      if (ratingThanks) {
        ratingThanks.classList.add('hidden');
        ratingThanks.textContent = tr('thanks');
      }
      if (ratingHint) ratingHint.classList.remove('hidden');
      if (reviewLink) reviewLink.classList.add('hidden');
      redirecting = false;
    }

    function showRatingThanks(value, withRedirect) {
      ratingValue = value;
      card.dataset.rating = String(value);
      paintStars(value);
      const reviewUrl = card.dataset.reviewUrl || '';
      if (ratingThanks) {
        ratingThanks.textContent = withRedirect && reviewUrl ? tr('thanks_redirect') : tr('thanks');
        ratingThanks.classList.remove('hidden');
      }
      if (ratingHint) ratingHint.classList.add('hidden');
      if (reviewLink && reviewUrl) reviewLink.classList.remove('hidden');
    }

    starButtons.forEach((button) => {
      button.addEventListener('click', () => {
        if (redirecting) return;
        const value = Number(button.dataset.rating);
        if (!Number.isFinite(value)) return;
        paintStars(value);
        const rated = (url) => {
          showRatingThanks(value, Boolean(url));
          if (url) {
            redirecting = true;
            setTimeout(() => {
              window.location.href = url;
            }, 750);
          }
        };
        fetch(`/api/orders/${encodeURIComponent(token)}/rate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ rating: value })
        })
          .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
          .then(({ ok, data }) => {
            const url = ok && data && data.redirectUrl ? data.redirectUrl : (card.dataset.reviewUrl || '');
            if (ok) card.dataset.rating = String(value);
            rated(url);
          })
          .catch(() => {
            rated(card.dataset.reviewUrl || '');
          });
      });
    });

    function showActive(status) {
      card.classList.remove('is-ready', 'is-collected', 'is-cancelled');
      if (statusLabelEl) statusLabelEl.textContent = labels[status] || tr('status_preparing');
      updateEta();
      document.title = tr('title_active', { n: card.dataset.displayNumber || '' });
    }

    function showReady() {
      card.classList.remove('is-ready', 'is-collected', 'is-cancelled');
      card.classList.add('is-ready');
      if (readyCheck) readyCheck.textContent = '✓';
      if (readyTitle) readyTitle.textContent = tr('ready_title');
      if (readySub) readySub.textContent = tr('ready_sub');
      if (readyNumber) readyNumber.textContent = `#${card.dataset.displayNumber || ''}`;
      document.title = tr('title_ready');
    }

    function showCollected() {
      card.classList.remove('is-ready', 'is-collected', 'is-cancelled');
      card.classList.add('is-collected');
      if (readyCheck) readyCheck.textContent = '✓';
      if (readyTitle) readyTitle.textContent = tr('collected_title');
      if (readySub) readySub.textContent = tr('collected_sub');
      if (readyNumber) readyNumber.textContent = `#${card.dataset.displayNumber || ''}`;
      document.title = tr('title_rating');
      resetRatingPanel();
      if (ratingValue > 0) showRatingThanks(ratingValue, false);
    }

    function showCancelled() {
      card.classList.remove('is-ready', 'is-collected', 'is-cancelled');
      card.classList.add('is-cancelled');
      if (readyCheck) readyCheck.textContent = '!';
      if (readyTitle) readyTitle.textContent = tr('cancelled_title');
      if (readySub) readySub.textContent = tr('cancelled_sub');
      if (readyNumber) readyNumber.textContent = `#${card.dataset.displayNumber || ''}`;
      document.title = tr('title_cancelled');
    }

    function handleStatus(status) {
      if (!status || status === lastStatus) return;
      lastStatus = status;
      if (status === 'ready') {
        showReady();
        notifyReady();
      } else if (status === 'collected') {
        showCollected();
      } else if (status === 'cancelled') {
        showCancelled();
      } else {
        showActive(status);
      }
    }

    function applyInitial() {
      if (initialStatus === 'ready') showReady();
      else if (initialStatus === 'collected') showCollected();
      else if (initialStatus === 'cancelled') showCancelled();
      else showActive(initialStatus);
    }

    if (collectedBtn) {
      collectedBtn.addEventListener('click', () => {
        showCollected();
      });
    }

    async function poll() {
      try {
        const res = await fetch(`/api/orders/${encodeURIComponent(token)}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (data.displayNumber) card.dataset.displayNumber = String(data.displayNumber);
        if (data.readyAt) card.dataset.readyAt = data.readyAt;
        if (data.googleReviewUrl) card.dataset.reviewUrl = data.googleReviewUrl;
        if (data.rating && Number(data.rating) > 0 && ratingValue === 0) {
          ratingValue = Number(data.rating);
          card.dataset.rating = String(ratingValue);
        }
        updateEta();
        handleStatus(data.status);
      } catch {
        /* keep the page alive if the network blips */
      } finally {
        schedule();
      }
    }

    function schedule() {
      clearTimeout(pollTimer);
      pollTimer = setTimeout(poll, document.hidden ? 30000 : 10000);
    }

    async function wakeLock() {
      if (!('wakeLock' in navigator) || document.hidden) return;
      try {
        await navigator.wakeLock.request('screen');
      } catch {}
    }

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        wakeLock();
        poll();
      }
    });

    updateNotifyState();
    applyInitial();
    updateEta();
    etaTimer = setInterval(updateEta, 15000);
    wakeLock();
    poll();
    void etaTimer;
  }

  /* ---------- Staff board (iPad / iPhone) ---------- */

  function initStaffBoard() {
    const root = document.getElementById('staffBoard');
    if (!root) return;
    const slug = root.dataset.slug;

    const connEl = document.getElementById('connStatus');
    const soundBtn = document.getElementById('staffSoundBtn');

    let soundEnabled = storageGet('bw_staff_sound') === '1';
    let audioCtx = null;

    function updateSoundBtn() {
      if (!soundBtn) return;
      soundBtn.textContent = soundEnabled ? 'الصوت شغال ✓' : 'تنبيه صوتي';
      soundBtn.setAttribute('aria-pressed', soundEnabled ? 'true' : 'false');
    }

    function ensureAudio() {
      if (!audioCtx) audioCtx = makeAudioContext();
      return unlockContext(audioCtx);
    }

    function staffChime() {
      if (!soundEnabled) return;
      const ctx = ensureAudio();
      if (!ctx) return;
      ctx.resume().then(() => playStaffChime(ctx)).catch(() => {});
    }

    if (soundBtn) {
      soundBtn.addEventListener('click', () => {
        if (soundEnabled) {
          soundEnabled = false;
          storageSet('bw_staff_sound', '0');
          updateSoundBtn();
          return;
        }
        soundEnabled = true;
        storageSet('bw_staff_sound', '1');
        updateSoundBtn();
        const ctx = ensureAudio();
        if (ctx) ctx.resume().then(() => playStaffChime(ctx)).catch(() => {});
      });
    }
    updateSoundBtn();

    const targets = {
      preparing: document.getElementById('col-preparing'),
      ready: document.getElementById('col-ready'),
      done: document.getElementById('doneBody'),
      stats: document.getElementById('statsGrid')
    };
    const countEls = {
      preparing: document.getElementById('count-preparing'),
      ready: document.getElementById('count-ready'),
      done: document.getElementById('count-done')
    };
    const doneList = document.getElementById('doneList');
    const sectionKeys = ['preparing', 'ready'];
    const last = {
      preparing: targets.preparing ? targets.preparing.innerHTML : '',
      ready: targets.ready ? targets.ready.innerHTML : '',
      done: targets.done ? targets.done.innerHTML : '',
      stats: targets.stats ? targets.stats.innerHTML : ''
    };

    function readCardIds() {
      const ids = new Set();
      root.querySelectorAll('.order-card[data-order-id]').forEach((card) => ids.add(card.dataset.orderId));
      return ids;
    }

    function setConn(state) {
      if (!connEl) return;
      connEl.classList.remove('conn--ok', 'conn--off');
      if (state === 'ok') {
        connEl.classList.add('conn--ok');
        connEl.textContent = 'متصل';
      } else {
        connEl.classList.add('conn--off');
        connEl.textContent = 'لا يوجد اتصال — إعادة المحاولة';
      }
    }

    function apply(data) {
      if (!data || !data.ok) throw new Error('bad payload');
      const previousIds = readCardIds();

      sectionKeys.forEach((key) => {
        const target = targets[key];
        if (!target) return;
        const html = (data.sections && data.sections[key]) || '';
        if (last[key] !== html) {
          target.innerHTML = html;
          last[key] = html;
        }
      });

      if (targets.stats) {
        const html = (data.sections && data.sections.stats) || '';
        if (last.stats !== html) {
          targets.stats.innerHTML = html;
          last.stats = html;
        }
      }
      if (targets.done) {
        const html = (data.sections && data.sections.done) || '';
        if (last.done !== html) {
          targets.done.innerHTML = html;
          last.done = html;
        }
      }

      const counts = data.counts || {};
      Object.keys(countEls).forEach((key) => {
        if (countEls[key]) countEls[key].textContent = String(counts[key] == null ? 0 : counts[key]);
      });
      if (doneList) doneList.classList.toggle('hidden', !counts.done);

      let newlyTracked = false;
      root.querySelectorAll('.order-card[data-order-id]').forEach((card) => {
        if (!previousIds.has(card.dataset.orderId)) {
          card.classList.add('order-card--new');
          newlyTracked = true;
          setTimeout(() => card.classList.remove('order-card--new'), 5000);
        }
      });
      if (newlyTracked) staffChime();
    }

    let pollTimer = null;
    let inFlight = false;
    let suppressUntil = 0;

    root.addEventListener('pointerdown', () => {
      suppressUntil = Date.now() + 800;
    }, { passive: true });

    function schedule(ms = 18000) {
      clearTimeout(pollTimer);
      pollTimer = setTimeout(poll, ms);
    }

    async function poll() {
      if (document.hidden) {
        schedule(30000);
        return;
      }
      if (Date.now() < suppressUntil) {
        schedule(1200);
        return;
      }
      if (inFlight) return;
      inFlight = true;
      try {
        const res = await fetch(`/api/staff/${encodeURIComponent(slug)}/board`, {
          cache: 'no-store',
          headers: { Accept: 'application/json' }
        });
        if (res.status === 401) {
          window.location.reload();
          return;
        }
        if (!res.ok) throw new Error('bad response');
        const data = await res.json();
        if (Date.now() < suppressUntil) {
          setConn('ok');
          return;
        }
        apply(data);
        setConn('ok');
      } catch {
        setConn('offline');
      } finally {
        inFlight = false;
        schedule(18000);
      }
    }

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        setConn('ok');
        schedule(250);
      }
    });

    schedule(18000);
  }

  /* ---------- Elapsed ticker (works with replaced cards) ---------- */

  function formatElapsed(iso) {
    const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
    const mins = Math.floor(seconds / 60);
    const secs = String(seconds % 60).padStart(2, '0');
    return `${mins}:${secs}`;
  }

  function initElapsedTicker() {
    function tick() {
      document.querySelectorAll('[data-elapsed]').forEach((el) => {
        const iso = el.getAttribute('data-elapsed');
        if (!iso) return;
        const text = formatElapsed(iso);
        if (el.textContent !== text) el.textContent = text;
      });
    }
    tick();
    setInterval(tick, 1000);
  }

  /* ---------- Confirmation dialogs (delegated for live cards) ---------- */

  document.addEventListener('submit', (event) => {
    const target = event.target;
    const form = target && target.closest ? target.closest('form[data-confirm]') : null;
    if (!form) return;
    const message = form.getAttribute('data-confirm');
    if (message && !window.confirm(message)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  /* ---------- Boot ---------- */

  if (document.getElementById('notifyStep')) {
    initNotifyPage();
  } else {
    const card = document.getElementById('orderStatus');
    if (card) initCustomerStatus(card);
  }
  initStaffBoard();
  initElapsedTicker();
})();
