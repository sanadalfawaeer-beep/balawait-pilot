'use strict';

import { buildPushPayload } from '@block65/webcrypto-web-push';
import views from '../../app/views.js';
import {
  bytesToBase64Url,
  getSetting,
  listPushSubscriptions,
  deletePushSubscription
} from './db.js';

const DEFAULT_SUBJECT = 'mailto:hello@balawait.jo';

async function generateVapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const publicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: bytesToBase64Url(publicBytes), privateKey: jwk.d };
}

function parseKeys(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.publicKey && parsed.privateKey) return parsed;
  } catch {}
  return null;
}

async function getVapid(env) {
  const envPublic = String(env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = String(env.VAPID_PRIVATE_KEY || '').trim();
  let keys = envPublic && envPrivate ? { publicKey: envPublic, privateKey: envPrivate } : null;

  if (!keys) {
    const stored = await getSetting(env, 'vapid_keys');
    keys = stored ? parseKeys(stored) : null;
  }
  if (!keys) {
    const generated = await generateVapidKeys();
    // INSERT OR IGNORE makes concurrent cold starts converge on the same keys.
    await env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
      .bind('vapid_keys', JSON.stringify(generated))
      .run();
    const stored = await getSetting(env, 'vapid_keys');
    keys = stored ? parseKeys(stored) : null;
    if (!keys) keys = generated;
  }

  return {
    subject: env.VAPID_SUBJECT || DEFAULT_SUBJECT,
    publicKey: keys.publicKey,
    privateKey: keys.privateKey
  };
}

async function getPublicKey(env) {
  return (await getVapid(env)).publicKey;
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
  return {
    title,
    body,
    url: `/o/${order.token}`,
    tag: isWelcome ? `enabled-${order.id}` : `order-${order.id}`,
    icon,
    badge: icon,
    dir: lang === 'en' ? 'ltr' : 'rtl',
    lang
  };
}

async function deliver(env, order, payload) {
  const subscriptions = await listPushSubscriptions(env, order.id);
  const summary = { total: subscriptions.length, sent: 0, failed: 0 };
  if (!subscriptions.length) return summary;

  let vapid;
  try {
    vapid = await getVapid(env);
  } catch (error) {
    console.warn('push configure failed:', error && error.message);
    summary.failed = subscriptions.length;
    return summary;
  }

  await Promise.all(subscriptions.map(async (row) => {
    const subscription = {
      endpoint: row.endpoint,
      expirationTime: null,
      keys: { p256dh: row.p256dh, auth: row.auth }
    };
    try {
      const pushPayload = await buildPushPayload(
        { data: payload, options: { ttl: 900, urgency: 'high' } },
        subscription,
        vapid
      );
      const res = await fetch(subscription.endpoint, {
        method: 'POST',
        headers: pushPayload.headers,
        body: pushPayload.body,
        signal: AbortSignal.timeout(6000)
      });
      if (res.ok) {
        summary.sent += 1;
      } else {
        summary.failed += 1;
        const status = res.status;
        if (status === 404 || status === 410) {
          try { await deletePushSubscription(env, row.id); } catch {}
        } else {
          const text = await res.text().catch(() => '');
          console.warn('push send failed:', status, text.slice(0, 200));
        }
      }
    } catch (error) {
      summary.failed += 1;
      console.warn('push send error:', error && error.message);
    }
  }));

  return summary;
}

async function sendReadyPush(env, order, shop) {
  if (!order || !order.token) return { total: 0, sent: 0, failed: 0 };
  return deliver(env, order, buildPayload(order, shop, 'ready'));
}

async function sendWelcomePush(env, order, shop) {
  if (!order || !order.token) return { total: 0, sent: 0, failed: 0 };
  return deliver(env, order, buildPayload(order, shop, 'welcome'));
}

export { getPublicKey, sendReadyPush, sendWelcomePush };
