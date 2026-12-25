'use strict';

(function () {
  // Request-budget polling for Cloudflare Workers Free (100k dynamic requests/day):
  // nothing polls while the tab is hidden (visibility/focus/online refresh immediately);
  // customers poll slower once Web Push is active, slower again when ready, slow down after 30 min,
  // and stop completely once collected/cancelled; staff board backs off while nothing changes.
  const CUSTOMER_POLL_VISIBLE_MS = 8000;
  const CUSTOMER_POLL_PUSH_MS = 14000;
  const CUSTOMER_POLL_READY_MS = 12000;
  const CUSTOMER_POLL_SLOW_MS = 60000;
  const CUSTOMER_POLL_SLOW_AFTER_MS = 30 * 60 * 1000;
  const STAFF_POLL_VISIBLE_MS = 4000;
  const STAFF_POLL_STEPS_MS = [4000, 7000, 10000];
  const STAFF_POLL_HIDDEN_MS = 60000;

  /* ---------- Shared helpers ---------- */

  function configureAudioSession() {
    try {
      // iOS Safari: treat alert tones like media playback so they can play with the ring/silent switch on.
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
    } catch {}
  }

  function makeAudioContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    configureAudioSession();
    try {
      return new Ctx();
    } catch {
      return null;
    }
  }

  function unlockContext(ctx) {
    if (!ctx) return null;
    configureAudioSession();
    try {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch {}
    return ctx;
  }

  function createLoudBus(ctx, boost = 2.6) {
    try {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -22;
      comp.knee.value = 18;
      comp.ratio.value = 10;
      comp.attack.value = 0.002;
      comp.release.value = 0.18;
      const master = ctx.createGain();
      master.gain.value = boost;
      master.connect(comp);
      comp.connect(ctx.destination);
      return master;
    } catch {
      return ctx.destination;
    }
  }

  function playTone(ctx, freq, delay, duration, gainValue = 0.12, type = 'sine', destination = null) {
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t0 = ctx.currentTime + delay;
    const level = Math.max(0.001, gainValue);
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(level, t0 + 0.015);
    gain.gain.setValueAtTime(level, t0 + duration * 0.72);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain).connect(destination || ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.03);
  }

  function playCustomerChime(ctx) {
    // Loud, layered ring (body + bright octave) through a compressor so it cuts through restaurant noise.
    const bus = createLoudBus(ctx, 2.8);
    const notes = [
      [987.77, 0.0, 0.2, 0.5],
      [1318.51, 0.14, 0.2, 0.5],
      [987.77, 0.31, 0.2, 0.48],
      [1318.51, 0.45, 0.2, 0.5],
      [987.77, 0.68, 0.2, 0.52],
      [1318.51, 0.82, 0.2, 0.52],
      [987.77, 0.99, 0.22, 0.5],
      [1318.51, 1.13, 0.58, 0.56]
    ];
    notes.forEach(([freq, delay, duration, gain]) => {
      playTone(ctx, freq, delay, duration, gain, 'triangle', bus);
      playTone(ctx, freq / 2, delay, duration, gain * 0.42, 'square', bus);
      playTone(ctx, freq * 2, delay, duration * 0.85, gain * 0.22, 'sine', bus);
    });
  }

  function playEnableChime(ctx) {
    const bus = createLoudBus(ctx, 2.0);
    playTone(ctx, 783.99, 0, 0.2, 0.42, 'triangle', bus);
    playTone(ctx, 783.99, 0, 0.2, 0.16, 'square', bus);
    playTone(ctx, 1046.5, 0.14, 0.34, 0.48, 'triangle', bus);
    playTone(ctx, 1046.5, 0.14, 0.34, 0.18, 'square', bus);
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

  function stopVibrating() {
    try {
      if (typeof navigator.vibrate === 'function') navigator.vibrate(0);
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
      notify_push: 'التنبيهات مفعّلة ✓ — رح يرنّ التلفون ويهتز لما يجهز',
      notify_inpage: 'الصوت والاهتزاز مفعّلين ✓ — أبقِ الصفحة مفتوحة',
      notify_none: 'التنبيه مش مفعّل — أبقِ الصفحة مفتوحة أو فعّله',
      notify_unlock: 'فعّل صوت التنبيه',
      notify_unlock_hint: 'اضغط «فعّل صوت التنبيه» عشان يرنّ التلفون لما يجهز',
      eta_under: 'أقل من دقيقة',
      eta_1: '~دقيقة',
      eta_2: '~دقيقتان',
      eta_many: '~{n} دقائق',
      eta_more: '~{n} دقيقة',
      ready_around: 'جاهز حوالي {time}',
      eta_overdue: 'أكثر من الوقت المتوقع',
      eta_overdue_hint: 'كان المتوقع يجهز حوالي {time}',
      thanks: 'شكراً لتقييمك!',
      thanks_redirect: 'شكراً لتقييمك! جاري تحويلك لجوجل...',
      status_new: 'قيد التحضير',
      status_preparing: 'قيد التحضير',
      status_ready: 'جاهز',
      status_collected: 'تم التسليم',
      status_cancelled: 'ملغي',
      title_active: 'طلبك #{n} — DorakQR',
      title_ready: '✓ طلبك #{n} جاهز — DorakQR',
      title_rating: 'قيّم تجربتك — DorakQR',
      title_cancelled: 'تم إلغاء الطلب — DorakQR',
      ready_title: 'طلبك جاهز',
      ready_sub: 'تفضل عالكاونتر — منستناك',
      collected_title: 'بالهناء والشفاء',
      collected_sub: 'شكراً لزيارتك — قيّم تجربتك',
      cancelled_title: 'تم إلغاء الطلب',
      cancelled_sub: 'احكي مع الموظف إذا في أي سؤال',
      tip_insecure: 'إشعارات المتصفح تحتاج اتصال آمن (HTTPS) — الصوت والاهتزاز شغالين طول ما الصفحة مفتوحة. افتح رابط الموقع الآمن للإشعارات.',
      tip_inapp: 'إشعارات المتصفح ما تشتغل داخل تطبيقات مثل واتساب وإنستغرام — الصوت والاهتزاز شغالين طول ما الصفحة مفتوحة. افتح الرابط في Chrome أو Safari.',
      tip_unsupported: 'هذا المتصفح ما بيدعم إشعارات المتصفح — الصوت والاهتزاز شغالين طول ما الصفحة مفتوحة. افتح الرابط في Chrome أو Safari.',
      tip_denied: 'إشعارات المتصفح محظورة لهذا الموقع — الصوت والاهتزاز بيشتغلوا طول ما الصفحة مفتوحة. للسماح: اضغط أيقونة القفل جنب الرابط ← الإشعارات ← سماح.',
      tip_dismissed: 'لازم تضغط «سماح» لما يطلب منك المتصفح الإشعارات. الصوت والاهتزاز شغالين طول ما الصفحة مفتوحة.',
      tip_push_failed: 'إشعارات النظام ما اشتغلت — الصوت والاهتزاز شغالين طول ما الصفحة مفتوحة.',
      staff_sound_off: 'تنبيه صوتي',
      staff_sound_on: 'الصوت شغال ✓',
      staff_conn_ok: 'متصل',
      staff_conn_off: 'لا يوجد اتصال — إعادة المحاولة'
    },
    en: {
      enabling: 'Enabling...',
      notify_push: "Alerts are on ✓ — your phone will ring and vibrate when it's ready",
      notify_inpage: 'Sound & vibration are on ✓ — keep this page open',
      notify_none: 'Alerts are off — keep this page open or turn them on',
      notify_unlock: 'Turn on alert sound',
      notify_unlock_hint: 'Tap “Turn on alert sound” so your phone rings when it’s ready',
      eta_under: 'under 1 min',
      eta_1: '~1 min',
      eta_2: '~2 min',
      eta_many: '~{n} min',
      eta_more: '~{n} min',
      ready_around: 'Ready around {time}',
      eta_overdue: 'Taking longer than expected',
      eta_overdue_hint: 'Expected around {time}',
      thanks: 'Thanks for your rating!',
      thanks_redirect: 'Thanks for your rating! Redirecting you to Google Maps...',
      status_new: 'Preparing',
      status_preparing: 'Preparing',
      status_ready: 'Ready',
      status_collected: 'Picked up',
      status_cancelled: 'Cancelled',
      title_active: 'Order #{n} — DorakQR',
      title_ready: '✓ Order #{n} is ready — DorakQR',
      title_rating: 'Rate your visit — DorakQR',
      title_cancelled: 'Order cancelled — DorakQR',
      ready_title: 'Your order is ready',
      ready_sub: "Pick it up at the counter — we're waiting for you",
      collected_title: 'Enjoy your meal',
      collected_sub: 'Thanks for visiting — rate your experience',
      cancelled_title: 'Order cancelled',
      cancelled_sub: 'Please ask the staff if you have any questions',
      tip_insecure: "Browser notifications need a secure (HTTPS) connection — sound and vibration work while the page is open. Open the site's HTTPS link for notifications.",
      tip_inapp: "Browser notifications don't work inside apps like WhatsApp or Instagram — sound and vibration work while the page is open. Open this link in Chrome or Safari.",
      tip_unsupported: "This browser doesn't support browser notifications — sound and vibration work while the page is open. Open this link in Chrome or Safari.",
      tip_denied: 'Browser notifications are blocked for this site — sound and vibration still work while the page is open. To allow them: tap the lock icon in the address bar → Notifications → Allow.',
      tip_dismissed: 'Please tap “Allow” when the browser asks for notifications. Sound and vibration work while the page is open either way.',
      tip_push_failed: "System notifications didn't work — sound and vibration still work while the page is open.",
      staff_sound_off: 'Sound alert',
      staff_sound_on: 'Sound on ✓',
      staff_conn_ok: 'Online',
      staff_conn_off: 'Offline — retrying'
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

  function bufferToBase64Url(buffer) {
    if (!buffer) return '';
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function sameKeyBytes(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function detectPushEnv() {
    const ua = navigator.userAgent || '';
    const isIOS = /iPad|iPhone|iPod/.test(ua)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const standalone = Boolean(
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
      || window.navigator.standalone === true
    );
    const inApp = /FBAN|FBAV|FB_IAB|Instagram|Line\/|WhatsApp|Twitter|TikTok|Snapchat|MicroMessenger/i.test(ua);
    const secure = window.isSecureContext !== false;
    const hasApi = 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
    const permission = 'Notification' in window ? Notification.permission : 'unsupported';
    let reason = null;
    if (!secure) reason = 'insecure';
    else if (isIOS && !standalone) reason = 'ios-tab';
    else if (inApp) reason = 'in-app';
    else if (!hasApi) reason = 'unsupported';
    else if (permission === 'denied') reason = 'denied';
    return { isIOS, standalone, inApp, secure, hasApi, permission, reason };
  }

  const TIP_KEYS = {
    insecure: 'tip_insecure',
    'in-app': 'tip_inapp',
    unsupported: 'tip_unsupported',
    denied: 'tip_denied',
    dismissed: 'tip_dismissed',
    'push-failed': 'tip_push_failed'
  };

  function showTip(el, reason) {
    if (!el) return;
    const key = reason ? TIP_KEYS[reason] : null;
    if (key) {
      el.textContent = tr(key);
      el.classList.remove('hidden');
    } else {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  function primeAlerts() {
    // Must run synchronously inside the tap: unlock audio, play the test ring and vibrate.
    const ctx = makeAudioContext();
    if (ctx) {
      configureAudioSession();
      try {
        ctx.resume().catch(() => {});
      } catch {}
      try {
        playEnableChime(ctx);
      } catch {}
    }
    vibrate([140, 80, 140]);
    return ctx;
  }

  async function setupPush(token) {
    // Background-only: the customer is already on the ETA screen with sound enabled.
    const env = detectPushEnv();
    if (env.reason) return { pushSubscribed: false, reason: env.reason };

    try {
      // Called synchronously before the first await, so the notification prompt keeps the tap gesture.
      let permission = Notification.permission;
      if (permission === 'default') permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        return { pushSubscribed: false, reason: permission === 'denied' ? 'denied' : 'dismissed' };
      }

      const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      await navigator.serviceWorker.ready;
      const keyRes = await fetch('/api/push/key', { cache: 'no-store' });
      if (!keyRes.ok) throw new Error(`push key HTTP ${keyRes.status}`);
      const keyJson = await keyRes.json();
      if (!keyJson || !keyJson.publicKey) throw new Error('push key missing');
      const serverKey = urlBase64ToUint8Array(keyJson.publicKey);

      let subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        const currentKey = subscription.options && subscription.options.applicationServerKey;
        const sameKey = currentKey && sameKeyBytes(new Uint8Array(currentKey), serverKey);
        if (!sameKey) {
          try {
            await subscription.unsubscribe();
          } catch {}
          subscription = null;
        }
      }
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: serverKey
        });
      }

      const json = typeof subscription.toJSON === 'function' ? subscription.toJSON() : null;
      let keys = json && json.keys && json.keys.p256dh && json.keys.auth ? json.keys : null;
      if (!keys) {
        keys = {
          p256dh: bufferToBase64Url(subscription.getKey('p256dh')),
          auth: bufferToBase64Url(subscription.getKey('auth'))
        };
      }

      const saveRes = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, subscription: { endpoint: subscription.endpoint, keys }, test: true })
      });
      const saveJson = await saveRes.json().catch(() => null);
      if (saveRes.ok && saveJson && saveJson.ok && saveJson.testSent !== false) {
        return { pushSubscribed: true, reason: null };
      }
      return { pushSubscribed: false, reason: 'push-failed' };
    } catch (error) {
      console.warn('notifications setup failed', error);
      return { pushSubscribed: false, reason: 'push-failed' };
    }
  }

  /* ---------- Notify-confirmation step ---------- */

  function initNotifyPage() {
    const step = document.getElementById('notifyStep');
    const mount = document.getElementById('statusMount');
    const card = document.getElementById('orderStatus');
    const notifyBtn = document.getElementById('notifyBtn');
    if (!step || !mount || !card) return;

    const token = card.dataset.token || step.dataset.token;
    const stepTip = step.querySelector('[data-notify-tip]');
    const env = detectPushEnv();
    let busy = false;

    showTip(stepTip, env.reason);

    function go(result) {
      step.classList.add('hidden');
      mount.classList.remove('hidden');
      try {
        history.replaceState({}, '', `/o/${encodeURIComponent(token)}`);
      } catch {}
      return initCustomerStatus(card, {
        token,
        audioCtx: result.audioCtx || null,
        soundEnabled: Boolean(result.audioCtx) || Boolean(result.pushSubscribed),
        notifyMode: result.mode || 'none',
        notifyReason: result.reason || null
      });
    }

    if (notifyBtn) {
      notifyBtn.disabled = false;
      notifyBtn.addEventListener('click', (event) => {
        event.preventDefault();
        if (busy) return;
        busy = true;
        notifyBtn.disabled = true;
        notifyBtn.textContent = tr('enabling');
        notifyBtn.classList.add('is-loading');

        // 1) Unlock sound + vibrate + show the ETA screen immediately. Never wait for push setup.
        const ctx = primeAlerts();
        const audioOn = Boolean(ctx);
        if (audioOn) storageSet('bw_sound', '1');
        let controller = null;
        try {
          controller = go({
            audioCtx: ctx,
            soundEnabled: audioOn,
            mode: audioOn ? 'inpage' : 'none',
            notifyReason: env.reason || null
          });
        } catch (error) {
          console.warn(error);
        }

        // 2) Try browser notifications / Web Push in the background; upgrade the status when it finishes.
        if (!env.reason) {
          setupPush(token).then((result) => {
            if (controller && typeof controller.applyPushResult === 'function') {
              controller.applyPushResult(result);
            }
          });
        }
      });
    }
  }

  /* ---------- Customer status controller ---------- */

  function initCustomerStatus(card, options = {}) {
    const token = options.token || card.dataset.token;
    const initialStatus = card.dataset.status || 'preparing';
    const env = detectPushEnv();
    let lastStatus = initialStatus;
    let soundEnabled = options.soundEnabled != null
      ? Boolean(options.soundEnabled)
      : storageGet('bw_sound') === '1';
    let notifyMode = options.notifyMode || storageGet('bw_notify') || (soundEnabled ? 'inpage' : 'none');
    let notifyReason = options.notifyReason || null;
    if (notifyMode === 'push') {
      if (env.reason) {
        notifyMode = soundEnabled ? 'inpage' : 'none';
        notifyReason = notifyReason || env.reason;
      } else if (env.hasApi && Notification.permission !== 'granted') {
        notifyMode = soundEnabled ? 'inpage' : 'none';
        notifyReason = notifyReason || (Notification.permission === 'denied' ? 'denied' : 'push-failed');
      }
    }
    if (!notifyReason && notifyMode !== 'push' && env.reason) notifyReason = env.reason;
    const audioAvailable = Boolean(window.AudioContext || window.webkitAudioContext);
    let audioCtx = options.audioCtx || null;
    let audioUnlocked = Boolean(options.audioCtx);
    let needsSoundUnlock = soundEnabled && audioAvailable && !audioUnlocked;
    let pollTimer = null;
    let etaTimer = null;
    let ratingValue = Number(card.dataset.rating || 0);
    let redirecting = false;
    let alertTimer = null;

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
    const etaBox = card.querySelector('[data-eta-box]');
    const etaHint = card.querySelector('[data-ready-by]');
    const etaReadyTime = (etaBox && etaBox.dataset.readyTime)
      || (etaHint ? (etaHint.textContent.match(/\d{1,2}:\d{2}/) || [''])[0] : '');
    const notifyState = card.querySelector('#notifyState');
    const enableNotifyBtn = card.querySelector('#enableNotifyBtn');
    const enableLabel = enableNotifyBtn ? enableNotifyBtn.textContent.trim() : '';
    const notifyTip = card.querySelector('[data-notify-tip]');
    const ratingThanks = card.querySelector('#ratingThanks');
    const ratingHint = card.querySelector('#ratingHint');
    const reviewLink = card.querySelector('#reviewLink');
    const starButtons = Array.from(card.querySelectorAll('.star'));
    const collectedBtn = card.querySelector('#collectedBtn');
    const replayAlertBtn = card.querySelector('#replayAlertBtn');
    const stopAlertBtn = card.querySelector('#stopAlertBtn');

    function ensureAudio() {
      if (!audioCtx) audioCtx = makeAudioContext();
      configureAudioSession();
      return unlockContext(audioCtx);
    }

    function unlockAudioNow(withChime = true) {
      const ctx = ensureAudio();
      if (ctx) {
        try {
          ctx.resume().catch(() => {});
        } catch {}
        if (withChime) {
          try {
            playEnableChime(ctx);
          } catch {}
        }
        audioCtx = ctx;
        soundEnabled = true;
        audioUnlocked = true;
        needsSoundUnlock = false;
        storageSet('bw_sound', '1');
        storageSet('bw_notify', notifyMode === 'none' ? 'inpage' : notifyMode);
        wakeLock();
      }
      vibrate([140, 80, 140]);
      return ctx;
    }

    function chime() {
      if (!soundEnabled) return;
      const ctx = ensureAudio();
      if (!ctx) return;
      try {
        ctx.resume().then(() => playCustomerChime(ctx)).catch(() => {});
      } catch {}
    }

    function fireReadyAlert() {
      chime();
      vibrate([320, 140, 320, 140, 620]);
    }

    function stopReadyAlert() {
      if (alertTimer) {
        clearInterval(alertTimer);
        alertTimer = null;
      }
      stopVibrating();
      if (stopAlertBtn) stopAlertBtn.classList.add('hidden');
    }

    function startReadyAlert(durationMs = 25000) {
      stopReadyAlert();
      if (stopAlertBtn) stopAlertBtn.classList.remove('hidden');
      fireReadyAlert();
      const startedAt = Date.now();
      alertTimer = setInterval(() => {
        if (Date.now() - startedAt >= durationMs) {
          stopReadyAlert();
          return;
        }
        fireReadyAlert();
      }, 2400);
    }

    function updateNotifyState() {
      if (notifyState) {
        if (needsSoundUnlock) {
          notifyState.textContent = tr('notify_unlock_hint');
        } else if (notifyMode === 'push') {
          notifyState.textContent = tr('notify_push');
        } else if (notifyMode === 'inpage') {
          notifyState.textContent = tr('notify_inpage');
        } else {
          notifyState.textContent = tr('notify_none');
        }
        notifyState.classList.toggle('is-on', !needsSoundUnlock && notifyMode !== 'none');
      }
      if (enableNotifyBtn) {
        const structuralBlock = Boolean(env.reason && env.reason !== 'denied');
        const showButton = needsSoundUnlock || (notifyMode !== 'push' && !structuralBlock);
        enableNotifyBtn.classList.toggle('hidden', !showButton);
        enableNotifyBtn.textContent = needsSoundUnlock ? tr('notify_unlock') : enableLabel;
      }
      showTip(notifyTip, notifyMode === 'push' ? null : notifyReason);
    }

    function applyPushResult(result) {
      if (!result) return;
      if (result.pushSubscribed) {
        notifyMode = 'push';
        notifyReason = null;
        storageSet('bw_notify', 'push');
      } else {
        if (notifyMode !== 'push') notifyMode = soundEnabled ? 'inpage' : 'none';
        notifyReason = result.reason || notifyReason || null;
        storageSet('bw_notify', notifyMode);
      }
      updateNotifyState();
    }

    if (enableNotifyBtn) {
      enableNotifyBtn.addEventListener('click', () => {
        if (needsSoundUnlock) {
          unlockAudioNow();
          updateNotifyState();
          return;
        }
        // Enable sound immediately; push setup runs in the background and upgrades the status.
        const ctx = unlockAudioNow();
        const clickEnv = detectPushEnv();
        if (ctx) {
          notifyMode = 'inpage';
          notifyReason = clickEnv.reason || null;
          storageSet('bw_notify', 'inpage');
        } else {
          notifyReason = clickEnv.reason || null;
        }
        updateNotifyState();
        enableNotifyBtn.textContent = needsSoundUnlock ? tr('notify_unlock') : enableLabel;
        if (!clickEnv.reason) {
          setupPush(token).then(applyPushResult);
        }
      });
    }

    function updateEta() {
      if (!etaValue) return;
      const readyAt = Date.parse(card.dataset.readyAt || '');
      if (!Number.isFinite(readyAt)) return;
      const remainingMs = readyAt - Date.now();
      const overdue = remainingMs <= 0;
      etaValue.textContent = overdue ? tr('eta_overdue') : formatEtaMinutes(Math.max(1, Math.ceil(remainingMs / 60000)));
      etaValue.classList.toggle('is-overdue', overdue);
      if (etaBox) etaBox.classList.toggle('is-overdue', overdue);
      if (etaHint) {
        if (overdue) {
          etaHint.textContent = etaReadyTime
            ? tr('eta_overdue_hint', { time: etaReadyTime })
            : tr('eta_overdue');
        } else if (etaReadyTime) {
          etaHint.textContent = tr('ready_around', { time: etaReadyTime });
        }
      }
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
      stopReadyAlert();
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
      document.title = tr('title_ready', { n: card.dataset.displayNumber || '' });
      if (soundEnabled && audioUnlocked) startReadyAlert();
    }

    function showCollected() {
      lastStatus = 'collected';
      clearTimeout(pollTimer);
      pollTimer = null;
      stopReadyAlert();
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
      lastStatus = 'cancelled';
      clearTimeout(pollTimer);
      pollTimer = null;
      stopReadyAlert();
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

    if (replayAlertBtn) {
      replayAlertBtn.addEventListener('click', () => {
        unlockAudioNow(false);
        startReadyAlert();
      });
    }

    if (stopAlertBtn) {
      stopAlertBtn.addEventListener('click', () => {
        stopReadyAlert();
      });
    }

    let pollInFlight = false;
    const pollStartedAt = Date.now();

    function isTerminalStatus() {
      return lastStatus === 'collected' || lastStatus === 'cancelled';
    }

    function customerPollMs() {
      if (lastStatus === 'ready') return CUSTOMER_POLL_READY_MS;
      if (Date.now() - pollStartedAt >= CUSTOMER_POLL_SLOW_AFTER_MS) return CUSTOMER_POLL_SLOW_MS;
      return notifyMode === 'push' ? CUSTOMER_POLL_PUSH_MS : CUSTOMER_POLL_VISIBLE_MS;
    }

    async function poll() {
      pollTimer = null;
      if (pollInFlight || document.hidden || isTerminalStatus()) return;
      pollInFlight = true;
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
        pollInFlight = false;
        schedule();
      }
    }

    function schedule() {
      clearTimeout(pollTimer);
      pollTimer = null;
      if (document.hidden || isTerminalStatus()) return;
      pollTimer = setTimeout(poll, customerPollMs());
    }

    function pollNow() {
      clearTimeout(pollTimer);
      pollTimer = null;
      if (document.hidden || isTerminalStatus()) return;
      poll();
    }

    async function wakeLock() {
      if (!('wakeLock' in navigator) || document.hidden) return;
      try {
        await navigator.wakeLock.request('screen');
      } catch {}
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        clearTimeout(pollTimer);
        pollTimer = null;
        return;
      }
      wakeLock();
      pollNow();
    });

    window.addEventListener('focus', () => {
      if (!document.hidden) pollNow();
    });

    window.addEventListener('online', () => {
      if (!document.hidden) pollNow();
    });

    updateNotifyState();
    applyInitial();
    updateEta();
    etaTimer = setInterval(updateEta, 15000);
    wakeLock();
    poll();
    void etaTimer;
    return { applyPushResult };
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
      soundBtn.textContent = soundEnabled ? tr('staff_sound_on') : tr('staff_sound_off');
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
        connEl.textContent = tr('staff_conn_ok');
      } else {
        connEl.classList.add('conn--off');
        connEl.textContent = tr('staff_conn_off');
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
    let boardVersion = root.dataset.boardVersion || '';
    let idleStep = 0;

    root.addEventListener('pointerdown', () => {
      suppressUntil = Date.now() + 800;
    }, { passive: true });

    function staffPollMs() {
      return STAFF_POLL_STEPS_MS[Math.min(idleStep, STAFF_POLL_STEPS_MS.length - 1)];
    }

    function schedule(ms = staffPollMs()) {
      clearTimeout(pollTimer);
      pollTimer = setTimeout(poll, ms);
    }

    async function poll() {
      if (document.hidden) {
        schedule(STAFF_POLL_HIDDEN_MS);
        return;
      }
      if (Date.now() < suppressUntil) {
        schedule(1200);
        return;
      }
      if (inFlight) {
        schedule(600);
        return;
      }
      inFlight = true;
      try {
        const sinceQuery = boardVersion !== '' ? `?since=${encodeURIComponent(boardVersion)}` : '';
        const res = await fetch(`/api/staff/${encodeURIComponent(slug)}/board${sinceQuery}`, {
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
        if (data.version != null) boardVersion = String(data.version);
        if (data.unchanged) {
          idleStep += 1;
          setConn('ok');
          return;
        }
        idleStep = 0;
        apply(data);
        setConn('ok');
      } catch {
        idleStep = 0;
        setConn('offline');
      } finally {
        inFlight = false;
        schedule();
      }
    }

    function refreshNow() {
      if (document.hidden) return;
      idleStep = 0;
      setConn('ok');
      schedule(150);
    }

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refreshNow();
    });

    window.addEventListener('focus', refreshNow);
    window.addEventListener('online', refreshNow);

    schedule(STAFF_POLL_VISIBLE_MS);
  }

  /* ---------- Admin: dialogs (Add shop / Settings) ---------- */

  function initAdminDialogs() {
    const dialogs = Array.from(document.querySelectorAll('dialog.admin-dialog'));
    if (!dialogs.length) return;
    document.querySelectorAll('[data-dialog-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dialog = document.getElementById(btn.getAttribute('data-dialog-open') || '');
        if (dialog && typeof dialog.showModal === 'function') dialog.showModal();
      });
    });
    dialogs.forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
      dialog.querySelectorAll('[data-dialog-close]').forEach((btn) => {
        btn.addEventListener('click', () => dialog.close());
      });
    });
    const errCode = new URLSearchParams(window.location.search).get('err') || '';
    if (['rate', 'password_current', 'password_short', 'password_match'].includes(errCode)) {
      const settingsPanel = document.getElementById('settings');
      if (settingsPanel && typeof settingsPanel.scrollIntoView === 'function') settingsPanel.scrollIntoView({ block: 'start' });
      return;
    }
    if (['shop', 'slug'].includes(errCode)) {
      const createDialog = document.getElementById('createShopDialog');
      if (createDialog && typeof createDialog.showModal === 'function') createDialog.showModal();
    }
  }

  /* ---------- Admin: copy link buttons ---------- */

  function initCopyButtons() {
    document.querySelectorAll('[data-copy-url]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const url = btn.getAttribute('data-copy-url') || '';
        const original = btn.textContent;
        try {
          await navigator.clipboard.writeText(url);
          btn.textContent = btn.getAttribute('data-copied-label') || 'Copied ✓';
        } catch {
          try { window.prompt('', url); } catch {}
        }
        setTimeout(() => { btn.textContent = original; }, 1600);
      });
    });
  }

  /* ---------- Elapsed ticker (works with replaced cards) ---------- */

  function formatElapsed(iso) {
    const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
    const mins = Math.floor(seconds / 60);
    const secs = String(seconds % 60).padStart(2, '0');
    return `${mins}:${secs}`;
  }

  function initElapsedTicker() {
    // Purely client-side: updates the timer labels every second locally. Zero network requests,
    // zero Worker/D1 usage; skipped on pages without timers (e.g. admin).
    if (!document.querySelector('[data-elapsed]')) return;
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
  initAdminDialogs();
  initCopyButtons();
  initElapsedTicker();
})();
