'use strict';

const webpush = require('web-push');
const {
  getSetting,
  setSetting,
  listPushSubscriptions,
  deletePushSubscription
} = require('./db');
const views = require('./views');

const SUBJECT = process.env.VAPID_SUBJECT || 'mailto:hello@balawait.jo';

async function getVapidKeys() {
  const envPublic = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  if (envPublic && envPrivate) return { publicKey: envPublic, privateKey: envPrivate };

  const stored = await getSetting('vapid_keys');
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (parsed && parsed.publicKey && parsed.privateKey) return parsed;
    } catch {}
  }

  const keys = webpush.generateVAPIDKeys();
  await setSetting('vapid_keys', JSON.stringify(keys));
  return keys;
}

let configuredKey = '';

async function configure() {
  const keys = await getVapidKeys();
  const fingerprint = `${keys.publicKey}:${keys.privateKey}`;
  if (configuredKey !== fingerprint) {
    webpush.setVapidDetails(SUBJECT, keys.publicKey, keys.privateKey);
    configuredKey = fingerprint;
  }
  return keys;
}

async function getPublicKey() {
  return (await configure()).publicKey;
}

function iconFor(shop) {
  return shop && shop.theme === 'holysmash'
    ? '/brands/holy-smash/icon-192.png'
    : '/icons/icon-192.png';
}

function buildPayload(order, shop, kind) {
  const lang = order.lang === 'en' ? 'en' : 'ar';
  const number = Number(order.display_number);
  const shopLabel = lang === 'en' && shop.name_en ? shop.name_en : shop.name_ar;
  const icon = iconFor(shop);
  const isWelcome = kind === 'welcome';
  const title = views.ct(lang, isWelcome ? 'push_welcome_title' : 'push_ready_title', isWelcome ? null : { number });
  const body = views.ct(lang, isWelcome ? 'push_welcome_body' : 'push_ready_body', isWelcome
    ? { number }
    : { number, shop: shopLabel });
  return JSON.stringify({
    title,
    body,
    url: `/o/${order.token}`,
    tag: isWelcome ? `enabled-${order.id}` : `order-${order.id}`,
    icon,
    badge: icon,
    dir: lang === 'en' ? 'ltr' : 'rtl',
    lang
  });
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label || 'timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function deliver(order, payload) {
  const subscriptions = await listPushSubscriptions(order.id);
  const summary = { total: subscriptions.length, sent: 0, failed: 0 };
  if (!subscriptions.length) return summary;

  try {
    await configure();
  } catch (error) {
    console.warn('push configure failed:', error.message);
    summary.failed = subscriptions.length;
    return summary;
  }

  await Promise.all(
    subscriptions.map(async (row) => {
      const subscription = {
        endpoint: row.endpoint,
        keys: { p256dh: row.p256dh, auth: row.auth }
      };
      try {
        // Never let a slow/unreachable push service hold a subscribe or staff action request open.
        await withTimeout(
          webpush.sendNotification(subscription, payload, { TTL: 900, urgency: 'high' }),
          6000,
          'push send timeout'
        );
        summary.sent += 1;
      } catch (error) {
        summary.failed += 1;
        const status = error && error.statusCode;
        if (status === 404 || status === 410) {
          try {
            await deletePushSubscription(row.id);
          } catch {}
        } else {
          console.warn(
            'push send failed:',
            status || (error && error.message),
            error && error.body ? String(error.body).slice(0, 200) : ''
          );
        }
      }
    })
  );

  return summary;
}

async function sendReadyPush(order, shop) {
  if (!order || !order.token) return { total: 0, sent: 0, failed: 0 };
  return deliver(order, buildPayload(order, shop, 'ready'));
}

async function sendWelcomePush(order, shop) {
  if (!order || !order.token) return { total: 0, sent: 0, failed: 0 };
  return deliver(order, buildPayload(order, shop, 'welcome'));
}

module.exports = { getPublicKey, sendReadyPush, sendWelcomePush };
