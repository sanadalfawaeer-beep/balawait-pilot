'use strict';

const webpush = require('web-push');
const {
  getSetting,
  setSetting,
  listPushSubscriptions,
  deletePushSubscriptionByEndpoint
} = require('./db');

const SUBJECT = process.env.VAPID_SUBJECT || 'mailto:hello@balawait.jo';

function getVapidKeys() {
  const envPublic = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  if (envPublic && envPrivate) return { publicKey: envPublic, privateKey: envPrivate };

  const stored = getSetting('vapid_keys');
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (parsed && parsed.publicKey && parsed.privateKey) return parsed;
    } catch {}
  }

  const keys = webpush.generateVAPIDKeys();
  setSetting('vapid_keys', JSON.stringify(keys));
  return keys;
}

let configuredKey = '';

function configure() {
  const keys = getVapidKeys();
  const fingerprint = `${keys.publicKey}:${keys.privateKey}`;
  if (configuredKey !== fingerprint) {
    webpush.setVapidDetails(SUBJECT, keys.publicKey, keys.privateKey);
    configuredKey = fingerprint;
  }
  return keys;
}

function getPublicKey() {
  return configure().publicKey;
}

async function sendReadyPush(order, shop) {
  if (!order || !order.token) return;
  const subscriptions = listPushSubscriptions(order.id);
  if (!subscriptions.length) return;

  try {
    configure();
  } catch (error) {
    console.warn('push configure failed:', error.message);
    return;
  }

  const payload = JSON.stringify({
    title: 'طلبك جاهز ☕',
    body: `طلب #${order.display_number} من ${shop.name_ar} جاهز — تفضل عالكاونتر`,
    url: `/o/${order.token}`,
    tag: `order-${order.id}`
  });

  await Promise.all(
    subscriptions.map(async (row) => {
      const subscription = {
        endpoint: row.endpoint,
        keys: { p256dh: row.p256dh, auth: row.auth }
      };
      try {
        await webpush.sendNotification(subscription, payload, { TTL: 900, urgency: 'high' });
      } catch (error) {
        const status = error && error.statusCode;
        if (status === 404 || status === 410) {
          try {
            deletePushSubscriptionByEndpoint(row.endpoint);
          } catch {}
        } else {
          console.warn('push send failed:', status || (error && error.message));
        }
      }
    })
  );
}

module.exports = { getPublicKey, sendReadyPush };
