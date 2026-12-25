# DorakQR

> **Branding note:** user-facing UI, manifests, push titles and icons now display **DorakQR** (Arabic: **دورك**). Internal identifiers kept for continuity — git repo, D1 database `balawait-db`, theme key `balawait`, legacy docs — may still say BalaWait.

The customer notification layer for counter pickup. The café's **original POS confirms the order**; DorakQR is separate and handles only:

**scan QR → enter order number → confirm notifications → see ETA → get notified when ready → rate → Google Maps listing.**

No order summary, no seller order creation, no POS replacement.

**Current pilot shop:** Holy Smash Burger — Mecca St (Dawood district), Amman.

---

## Live HTTPS — Cloudflare Workers + D1 ($0)

**https://dorakqr.com** — Cloudflare Worker **`dorakqr`** (account `5ceb2a2ce724b5510d40e22180fd8ae6`, worker URL `dorakqr.sanadalfawaeer.workers.dev`) attached to the `dorakqr.com` zone (`e8dfa1e2d98d980a5dbe9c7fa95fdf25`, nameservers `nicolas.ns.cloudflare.com` + `stephane.ns.cloudflare.com`, Cloudflare Free plan) through Workers routes for `dorakqr.com/*` and `www.dorakqr.com/*`. `www.dorakqr.com` 301-redirects to the apex inside the Worker.

- Customer (Holy Smash): https://dorakqr.com/s/holy-smash
- Staff chooser: https://dorakqr.com/staff → pick **هولي سماش برجر** (PIN `1234`)
- Admin: https://dorakqr.com/admin (Arabic/English; initial password from the `ADMIN_PASSWORD` Worker secret, changeable from the admin page — stored as a PBKDF2 hash in D1 `settings.admin_password`)
- Health: https://dorakqr.com/health
- Static assets (`/styles.css`, `/app.js`, `/sw.js`, icons, brand images) are served from `app/public` by Cloudflare Workers Static Assets from the CDN edge — they do not invoke the Worker and do not count toward the Worker request quota.
- Dynamic HTML, API, manifests, QR SVGs and redirects run in the Worker (`worker/src/index.js`, Hono) with `worker/src/db.js` (D1 data layer) and `worker/src/push.js` (`@block65/webcrypto-web-push`, RFC 8291 `aes128gcm` + VAPID over Web Crypto, works in the Workers runtime).
- **Database:** **Cloudflare D1** (SQLite) database `balawait-db`, ID `60b55ecf-cd3f-4425-b413-9cb2d93fdb33`, region WEUR. Schema in `worker/schema.sql` (tables: `shops`, `orders`, `events`, `daily_stats`, `daily_logs`, `subscriptions`, `push_subscriptions`, `settings`). All state — shops, orders, events, daily counters, daily log archive, restaurant subscriptions, push subscriptions, VAPID keys — persists in D1.
- **Daily reset + daily log:** the business day rolls over at **4:00 AM Amman time** (staff board, today's stats, order lookup and numbering reset automatically). A Cron Trigger (`5 1 * * *` UTC = 04:05 Amman) archives every finished day into `daily_logs`; the admin "Daily log" page (`/admin/shops/{slug}/log`) shows each day's totals and opens a per-order detail page. If the cron ever misses, opening the log page backfills missing days on demand.
- **Worker config** (`worker/wrangler.toml`): D1 binding `DB`, vars `PUBLIC_BASE_URL=https://dorakqr.com` and `VAPID_SUBJECT=https://dorakqr.com`; secrets `SESSION_SECRET`, `ADMIN_PASSWORD`. VAPID keys are generated once with Web Crypto and stored in D1 `settings` (`vapid_keys`), unless `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` secrets are set.
- **Deploy:** `cd worker; npx wrangler deploy`. First-time DB setup: `npx wrangler d1 execute balawait-db --remote --file=schema.sql`. Secrets: `npx wrangler secret put SESSION_SECRET` and `npx wrangler secret put ADMIN_PASSWORD`.
- **Why Cloudflare for the pilot:** Workers Free gives **100,000 requests/day** (static CDN assets excluded), D1 Free gives **5M row reads/day, 100k row writes/day, 5 GB storage** — no daily quota cliff at café volume and no card required. If the pilot ever outgrows Free, Workers Paid is a flat **$5/month** (10M requests/month, D1 included), still far from usage-based Firestore Blaze billing.
- **DNS note:** `dorakqr.com` now uses Cloudflare nameservers set at Namecheap. The Worker is attached as zone routes on the existing proxied DNS records for apex and `www` (Cloudflare Universal SSL must finish issuing on a new zone before HTTPS serves the Worker).

**Legacy / fallback stack (not production):** the earlier Netlify site `dorakqr.netlify.app` + Google Firestore (project `balawait-pilot`, Spark tier) and the Node/Express app in `app/` remain in the repo for reference. Firestore Spark's daily quota was exhausted during testing, which is why production moved to Workers + D1. The legacy deploy command was `npx netlify-cli@latest deploy --build --prod --skip-functions-cache` with env `FIREBASE_SERVICE_ACCOUNT`, `FIREBASE_PROJECT_ID=balawait-pilot`, `PUBLIC_BASE_URL`, `SESSION_SECRET`, `ADMIN_PASSWORD`; `web-push` is pinned to 3.6.7 (CommonJS) for Netlify Functions.

## Run it locally

### Cloudflare Worker + D1 (production code path)

```powershell
cd worker
npm install
npx wrangler d1 execute balawait-db --local --file=schema.sql   # first time / after resetting local state
npx wrangler dev --port 8787
```

Local secrets/vars live in `worker/.dev.vars` (gitignored): `SESSION_SECRET`, `ADMIN_PASSWORD`, `PUBLIC_BASE_URL=http://localhost:8787`. Open `http://localhost:8787`. Local D1 state lives under `worker/.wrangler/` and is keyed by the `database_id` in `wrangler.toml` (re-run the local schema command if you change it). `npm run smoke` in `worker/` runs the live black-box suite (114 checks; set `SMOKE_TEST_PASSWORD=1` locally to add 4 opt-in admin password change/restore checks); set `BASE_URL` and `PUBLIC_BASE_URL` to the target origin.

### Legacy Node/Express + Firestore app

Requires the Firebase service-account key (gitignored at `C:\Users\user\balawait\firebase-service-account.json`) passed explicitly through env — either `FIREBASE_SERVICE_ACCOUNT` (full JSON) or `GOOGLE_APPLICATION_CREDENTIALS` (path to the file).

```powershell
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\Users\user\balawait\firebase-service-account.json"
$env:FIREBASE_PROJECT_ID = "balawait-pilot"
cd app
npm install
npm run seed
npm start
```

Open `http://localhost:3000`. For the Firestore emulator instead of production data, start `firebase emulators:start --only firestore --project balawait-pilot` and add `$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"` before running the server/tests.

| Route | What it is |
|---|---|
| `/s/holy-smash` | Holy Smash customer QR landing page |
| `/staff/holy-smash` | Holy Smash iPad board — PIN `1234` (change it) |
| `/stand/holy-smash` | Printable A6 QR stand |
| `/s/rabieh` · `/staff/rabieh` | Demo café (PIN `1234`) — legacy Firestore seed/demo only; production D1 seeds only Holy Smash |
| `/admin` | Admin dashboard (Arabic + English): per-shop today stats, QR preview/download, customer/staff/stand links, copy link, daily log link, create/edit/delete shop (Holy Smash protected); **+ Add a shop** popup dialog; header links beside **Log out**: Shops · Subscriptions · Settings |
| `/admin/subscriptions` | Subscription manager page: plan, status (Trial/Active/Paused/Cancelled), monthly fee (JOD), start & renewal dates, notes; active count + monthly revenue summary; status badge on shop card |
| `/admin/settings` | Settings page: change admin password (current / new ≥ 8 chars / confirm) |
| `/admin/shops/{slug}/log` · `/admin/shops/{slug}/log/{date}` | Daily log — one row per finished day (orders, collected, cancelled, unfinished, QR scans, rating, avg prep, on-time %) + per-order detail page |
| `/o/{token}` | Customer ETA / ready / rating page |
| `/api/staff/{slug}/board` | Live board fragments (adaptive 4 → 7 → 10 s polling while visible, `?since=version` returns lightweight `unchanged` unless orders changed, zero requests while hidden, immediate on focus, staff session) |
| `/api/orders/{token}` · `/api/orders/{token}/rate` | Customer status JSON · save rating, return Google URL |
| `/api/push/key` · `/api/push/subscribe` · `/sw.js` | Web Push key, subscription storage, service worker |
| `/staff/{slug}/manifest.webmanifest` · `/s/{slug}/manifest.webmanifest` | Per-shop PWA manifests |

The Worker seeds the pilot shop automatically on first request (`ensurePilotShop` in `worker/src/db.js`):

- **`holy-smash`** — هولي سماش برجر / Holy Smash Burger, PIN `1234` (temporary — change it), ETA **8 min**, `holysmash` theme, Google link set to the restaurant's direct Google Maps place page (`https://www.google.com/maps/place/Holy+smash+burger/@31.9738477,35.8410213,17z/...`). No fake orders.
- The legacy Node app's `npm run seed` creates `holy-smash` plus demo café **`rabieh`** with 3 sample orders in Firestore.

---

## How it works

### Customer

1. Scans the static QR → enters the order number (digits, 1–9999). The lookup POST always answers with a 303 redirect (Post/Redirect/Get): active orders go to `/o/{token}?step=notify`, errors go back to `/s/{slug}?err=...`, so refreshing any customer screen never resubmits a form or lands on an error page.
2. DorakQR opens a tracking record for that number today (`preparing`, ETA = shop default). It appears on the staff iPad board within ~4–10 s (4 s right after any change, backing off to 10 s while idle; immediate when the board regains focus/refreshes).
3. **Alert-permission screen:** «اسمح لنا ننبّهك» with one big button «اسمح بالصوت والاهتزاز» / “Allow sound & vibration” (a real `<button>`, disabled until JS is attached, so an early tap can never skip it). Tapping it unlocks audio inside the tap, **plays a short test ring and vibrates immediately**, then — when supported — asks for browser notification permission and subscribes to Web Push (the server sends a welcome push). There is no skip button. Sound + vibration work whether or not notification permission/push succeeds; tips explain any browser limits. Refreshing `/o/{token}?step=notify` while the order is still preparing reloads this screen; once the order is ready (or the customer already confirmed and the URL is `/o/{token}`), a refresh lands on the ready/status screen.
4. **ETA screen:** order number, «قيد التحضير», live countdown «~8 دقائق», ready-by time, alert status. When the expected ready time passes and the order is still preparing, the ETA switches to **«أكثر من الوقت المتوقع» / “Taking longer than expected”** with «كان المتوقع يجهز حوالي HH:MM» / “Expected around HH:MM” instead of counting down to “under 1 minute”. If the customer reloads the page while waiting, a one-tap «فعّل صوت التنبيه» / “Turn on alert sound” button unlocks audio again.
5. **Ready:** staff tap «جاهز» → the page switches to the red «طلبك #N جاهز» screen (with a «رقم الطلب» / “Order number” label above the big order number), rings a loud layered 8-pulse chime and vibrates every 2.4 s for up to 25 s (with «إيقاف الصوت» / “Stop sound” and «رنّ التنبيه» / “Ring alert” controls). Collecting, cancelling or undoing the order stops the alert. On supported platforms Web Push is also sent with the order number in the title and body, in the customer's language with the shop's icon.
6. **Rating:** staff tap «تم التسليم» (or customer taps «استلمت طلبي — قيّم تجربتك» on the ready screen) → 1–5 star screen → rating stored → short thank-you → **redirect to the shop's direct Google Maps place page** (e.g. Holy Smash Burger's listing, not a Google search).

### Staff (iPad-first)

- `/staff` shows a **shop chooser** listing every restaurant/café in the database; picking one goes to `/staff/{slug}`.
- **Arabic / English toggle** on all staff screens: chooser (`/staff`), PIN login and board. It uses the same `bw_lang` cookie as the customer UI (`/lang/en?next=...`); the staff board and `/api/staff/{slug}/board` fragments render in the selected language (LTR + English labels, buttons, stats, messages, and JS strings for Online/Offline and sound toggle).
- Enter the shop PIN → the login screen and board adopt that shop's visual identity (for Holy Smash: red/cream palette, Holy Smash logo, Anton/Cairo, red/ink action buttons, `Powered by DorakQR` footer). `/staff` chooser and `/admin` stay in DorakQR branding.
- **Bigger logos on staff UI:** Holy Smash header logo 66px (52px phone), login logo 148px (132px phone), larger DorakQR brand and shop logos on the chooser. The restaurant name and live Online/Offline pill sit directly beside the logo in the staff board header; the remaining controls (sound, customer view, QR poster, language, logout) sit on the opposite side (or the row below on phones).
- Orders appear automatically when customers enter their numbers (board polls adaptively 4 → 7 → 10 s while visible and resets to 4 s after any change; hidden tabs make no requests and refresh immediately on focus/visibility); new cards highlight and can chime (optional sound toggle).
- Two columns: **قيد التحضير** and **جاهز**; collapsed **خلصت اليوم** list with ratings.
- Actions: **جاهز**, **تم التسليم**, undo within 30 s, cancel.
- Stats: today's tracked orders, preparing, ready now, median prep, on-time %, QR scans.
- Works as an iPad Home Screen web app (per-shop manifest + icons).

### Holy Smash customer branding

Shop `holy-smash` uses the **`holysmash` customer theme** (set in `/admin` → Edit shop → Customer theme):

- Official Holy Smash logo (red on light cards, white on the deep-red ready/rating cards), wavy red/white divider, red `#9D2235` / dark red `#7E1B2A` / cream `#FBF6EE` / ink `#2A1416`, heavy Cairo Arabic headings, Anton numbers, small “Powered by DorakQR” footer.
- Customer-facing manifest uses the red Holy Smash theme and icons; `/s/holy-smash` adds to Home Screen as “Holy Smash Burger”.
- Brand assets live in `app/public/brands/holy-smash/` (`logo-red.png`, `logo-white.png`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`).
- Staff login and staff board also use the `holysmash` theme (logo, colours, fonts); the `/staff` chooser and `/admin` stay in DorakQR branding.

### Customer languages (Arabic / English)

Customer screens — lookup, notification confirmation, ETA, ready, rating — have a pill toggle above the card (`English` on Arabic pages, `العربية` on English pages). Arabic (RTL) is the default; choosing English sets a `bw_lang` cookie, switches to `dir="ltr"`, uses `name_en` for the shop, and translates the customer copy, ETA formatting and dynamic JS messages (chime/ready states, rating thanks, page titles). Switching language on the notification step keeps the order context (`/o/{token}?step=notify`), and on the status page keeps `/o/{token}`. The `/staff` chooser, staff login, staff board and `/admin` (login, dashboard, edit shop) all have the same English/Arabic toggle; customer & staff default to Arabic, admin uses the same `bw_lang` cookie.

### Alerts — sound, vibration, and Web Push

- **Sound + vibration (primary in-page alert):** browsers have no separate “sound permission” dialog; they only require a user tap to unlock audio. The confirmation screen is that explicit permission ask. Pressing it synchronously creates/resumes the `AudioContext` inside the tap, plays a loud two-note test chime and vibrates (`navigator.vibrate([140, 80, 140])`), **immediately reveals the ETA screen and starts polling**, and only then attempts browser notification permission + Web Push **in the background** (status text upgrades to “Alerts are on” when push succeeds; a slow/stalled push service or ignored notification prompt can never block sound alerts). Push sends have a 6 s timeout server-side so staff actions and subscribe calls cannot hang. When the order becomes ready the page rings a **loud layered 8-pulse chime** (triangle + lower square body + bright octave at 988 / 1319 Hz, routed through a `DynamicsCompressor` with a 2.8× master boost) and vibrates (`[320, 140, 320, 140, 620]`) every 2.4 s for 25 s, with «إيقاف الصوت» and «رنّ التنبيه» buttons. `navigator.audioSession.type = 'playback'` is set on iOS Safari so alert tones play like media; Android Chrome supports vibration, **iOS Safari has no vibration API** (sound + full-screen alert still work while the page is open). Actual loudness still depends on the phone's media volume — the app now drives the Web Audio output near its digital limit.
- **Keep the page open:** the ETA page holds a screen wake lock while visible and polls on a request budget: **8 s** while waiting (in-page sound), **14 s** once Web Push is active (push is the primary alert), **12 s** when the order is ready (to catch collected/cancelled), **60 s** after 30 minutes, **zero requests while hidden or once collected/cancelled**; returning to the tab polls immediately. So the in-page ring still fires promptly and no background tab can burn the free quota. Reloading the ETA page requires one tap on «فعّل صوت التنبيه» because browsers only unlock audio from a gesture.
- **Web Push (background notification, when supported):** Android Chrome, desktop browsers, iOS Home Screen web apps (iOS 16.4+), over **HTTPS** or localhost. VAPID keys are generated once and stored in `settings`, or set via `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`.
- **End-to-end confirmation on enable:** after saving the subscription, `POST /api/push/subscribe` (with `test: true`) sends a welcome push (`التنبيهات مفعّلة ✓` / `Notifications are on ✓`) through the exact same Web Push path used for ready alerts. If that test fails, the customer stays in sound + vibration mode with a tip instead of a false “push is on”.
- **Subscription hygiene:** before subscribing, the client checks whether an existing subscription was created with a different VAPID key and refreshes it; if `PushSubscription.toJSON()` is unavailable, `getKey()` buffers are converted to base64url correctly.
- **Language + branding:** the tracking order stores the customer's language (`lang`), so ready and welcome pushes are Arabic or English; the payload carries `icon`/`badge` (Holy Smash red icon for the `holysmash` theme), `dir`, `lang`, and Android `vibrate`. Tapping the notification opens/focuses `/o/{token}`.
- **iPhone Safari tab (normal QR scan):** sound + full-screen alert work while the page stays open; vibration isn't available in Safari. Apple does not allow Web Push in a Safari tab, so background notifications only work if the customer adds the page to their Home Screen — the customer UI **does not show any Add-to-Home-Screen tip or nag**.
- **Other tips:** in-app browsers (WhatsApp/Instagram/etc. → open in Chrome/Safari), non-HTTPS connections, browsers without Notification/Push, blocked permission, dismissed prompt, or a failed server test push. Sound + vibration keep working in all of these while the page is open, except where the browser has no audio/vibration support at all.
- Push subscriptions are removed on collect/cancel; expired endpoints (404/410) are cleaned automatically. Staff board events log `push_subscribed` and `ready_push` (`total`/`sent`/`failed`) for diagnostics.

### ETA

Uses the shop's **default ETA** (`default_eta_min`, editable in `/admin`) copied to each tracking order. Per-order ETA / POS-provided ETA is a later addition.

### Daily reset & daily log

- **Reset every 24 hours:** the business day is Jordan time (`Asia/Amman`, UTC+3) with a **4:00 AM cutoff**. At 04:00 Amman the staff board, "today" stats, customer lookup and order-number day all reset automatically (`business_date` switches to the new date). Historical orders stay in D1 (and old `/o/{token}` links remain valid) rather than being deleted.
- **Daily archive:** a Cron Trigger runs at **01:05 UTC (04:05 Amman)** and writes one `daily_logs` row per shop for each finished day that has orders: total, collected, cancelled, unfinished, ready count, ratings count/sum, QR scans, median prep, median handoff, on-time %. The same backfill runs on demand when an admin opens the daily log.
- **Admin daily log:** each restaurant card has a **Daily log** button → `/admin/shops/{slug}/log` shows today's live row plus every archived day (newest first). Tapping a day opens `/admin/shops/{slug}/log/{date}` with that day's summary cards and per-order table (number, status, rating, ETA, created/ready/collected times). Both pages are Arabic/English and RTL-aware.

---

## Free-plan request budget

Designed to stay far below Cloudflare Workers Free **100,000 dynamic requests/day** (and D1 Free 5M row reads / 100k writes per day) even at café volume (250 orders/day, two staff tabs open 14 h):

- **Customer polling (`app/public/app.js`):** 8 s while waiting and visible without push (~60 requests for an 8-min wait), 14 s when Web Push is active (~34, push is the primary alert), 12 s once ready (to catch collected/cancelled), 60 s after 30 minutes, and **zero requests while the tab is hidden, on the rating/collected screen, or after cancellation**. Returning to the tab / focusing / reconnecting polls immediately. A forgotten background tab can no longer drain the quota.
- **Staff board polling:** adaptive **4 → 7 → 10 s** while visible, resets to 4 s after any change, zero network requests while hidden, immediate refresh on focus/visibility/online. Unchanged polls read only the single `daily_stats` row (`?since=version`) and a 5 s cached shop.
- **No pointless board version bumps:** opening the customer page (`page_open`), repeat lookups of an existing order, and status polls no longer bump `board_version`; only real order mutations (new tracking order, ready, collected, undo, cancel, rating) do, so open staff tabs don't refetch the day's orders for nothing.
- **No presence writes:** `last_seen_at` was unused, so status polling no longer writes it (previously up to 2 D1 writes/min per open order).
- **Admin page:** stats load once per admin page view; there is no auto-refresh or polling.
- **Daily archive cron:** one scheduled invocation per day (`5 1 * * *` UTC); the daily log page only queries archived rows plus today's summary, and backfills only missing days.
- **Static CDN:** `/styles.css`, `/app.js`, `/sw.js`, icons and brand images are served by Workers Static Assets without invoking the Worker.
- **Expected usage:** roughly **25–35k dynamic Worker requests/day** in a busy day (≈10–15k customer polls + ≈10–16k staff polls + a few thousand page/API loads), well under 100k. D1 row reads stay under ~100k/day and writes ~3–5k/day. The only limit worth watching is the 100k/day Worker request cap; Workers Paid is a flat **$5/month** for 10M requests/month if the café ever runs many tablets all day.

---

## Verify

### Cloudflare Worker + D1 (production code path)

With `wrangler dev --port 8787` running locally, or against production with `BASE_URL=https://dorakqr.com`:

```powershell
cd worker
$env:BASE_URL = "http://127.0.0.1:8787"
$env:PUBLIC_BASE_URL = "http://localhost:8787"
node smoke.js
```

**114/114 checks passed** locally and against **https://dorakqr.com** on Cloudflare (D1 backend); with `SMOKE_TEST_PASSWORD=1` locally, 4 extra opt-in checks cover a real admin password change → old password rejected → new password login → restore (118/118). Coverage: health/runtime, static CSS/app.js/service worker + request-budget polling constants, pilot shop seed/theme/manifest, DorakQR branding on customer footer + home page (and no public staff PIN), Holy Smash-themed stand poster with scalable QR, Holy Smash Google Maps place URL migration, admin login in Arabic (default) and English + toggle, admin dashboard stats/QR preview/download/copy link/daily log/delete + header links to the standalone Settings and Subscription manager pages, Settings page (change-password form, validation, opt-in real change/restore), Subscription manager page (save, validation, summary, shop-card status badge in English + Arabic), Add-a-shop popup dialog, daily log today row + reset explanation + day detail page (orders, statuses, ratings) + invalid/future date rejection, create/edit/delete shop + invalid Google URL rejection, protected pilot shop cannot be deleted, password-change validation (wrong current/short/mismatch), QR SVG (`viewBox` for responsive inline rendering) + stand page QR content matching the shop URL, staff auth/board API + versioned cheap polling (`since` → `unchanged`, bump on changes), no board version bump on customer page opens or repeat lookups, English staff chooser/login/board/API, Post/Redirect/Get lookup + refresh-safe notify/ready/cancelled/error URLs, notify screen with no skip button, tracking order creation/reuse, rating/order number, ready ring/stop controls, ETA/overdue hooks, status API, push key + subscription validation/storage, advance → ready → collect, rating validation/storage/Google redirect URL, cancelled/collected states, Arabic/English toggle and safety of `next`, Holy Smash themes/logos. The suite creates a temporary shop and deletes it (cascade) at the end, leaving D1 with only the pilot shop.

### Legacy Node + Firestore app

With the server running:

```bash
cd app
npm run smoke
```

**123 checks passed** (Firestore backend, also runs against the Firestore emulator) — canonical Holy Smash Google Maps URL, admin shop create/edit + invalid Google URL rejection, QR SVG, staff auth/board API + versioned cheap polling (`since` → `unchanged` without sections, bump on order changes), English staff chooser/login/board/API (including localized errors, cards, stats and action messages), Post/Redirect/Get lookup + refresh-safe notify/ready/cancelled/error URLs, overdue ETA state in Arabic and English, lookup → alert-permission screen (sound & vibration ask, no skip button, JS-gated button + guidance slot), tracking order creation/reuse + stored customer language, no order summary, ETA/status API (including ring-again/stop-sound controls and order number on the rating screen), push key/service worker (icon + vibration options), loud-chime client bundle with non-blocking push setup, no Home Screen install tip, faster polling constants, and overdue ETA copy, VAPID settings persistence, subscription validation/storage/cleanup, advance to ready, undo, collect, rating validation/storage/Google redirect URL, cancelled and collected states, Arabic/English toggle on lookup / notify / status pages (including safe redirect next and keeping order context), Holy Smash customer theme/logo/manifest, themed staff board/login, and the `/staff` shop chooser. The test deletes its temporary shop, orders, events, counters and subscriptions from Firestore.

---

## Project layout

```
balawait/
  worker/       Cloudflare Worker + D1 production backend (Hono, wrangler.toml, schema.sql, smoke.js)
  app/          shared views.js + static assets (app/public), and legacy Node 24 + Express 5 + Firestore app
  research/
    holy-smash-brief.md        public brand/menu info + dry-run checklist for the pilot shop
    smart-pager-competitor.md  Smart Pager (Jaber Group, 99Grill, Mecca St) teardown
  README.md
```

The earlier project folder `C:\Users\user\cafe-status-demo` is kept untouched as an archive and is not used by this project.

---

## Before the pilot

1. Replace the temporary **PIN** for `holy-smash` in `/admin`; confirm the Arabic/English brand names, the ETA, and that the Google link opens the restaurant's Google Maps place page directly (currently the canonical place URL `https://www.google.com/maps/place/Holy+smash+burger/@31.9738477,35.8410213,17z/...` — swap in a Google Business Profile review link `https://g.page/r/.../review` from the manager if he prefers).
2. Live production is **https://dorakqr.com** on Cloudflare Workers + D1 (HTTPS + `www` → apex redirect verified). Push subscriptions are per origin, so customers must subscribe on the live origin; old Render/Netlify test subscriptions do not carry over. If a local network still resolves the old Netlify IPs, flush DNS or wait for the cached nameserver delegation TTL (≤ 1 h) / reboot the router.
3. Test on the manager's iPad (Safari → Add to Home Screen) and on customer phones (Android + iPhone).
4. Get the **POS name/vendor** (no replacement — only for order-number validation and real ETA later) and ask whether he knows Smart Pager at 99Grill.
5. Confirm the final logo/brand colours (the current theme already uses the official Holy Smash red/cream/logo).

## Known limits

- No POS validation: any number 1–9999 creates a tracker card; staff can cancel wrong/prank cards.
- No per-order ETA, no repeat-ring button, no auto-expiry, no low-rating gating (all ratings redirect to Google).
- No seller order creation, no order items, no WhatsApp/phone capture.
- Customer, staff and admin UIs are Arabic-first with an English toggle.
- In-page sound + vibration require the order page to stay open (screen wake lock is held while visible). If the page is closed/backgrounded, only Web Push can deliver the ready alert (Android Chrome, desktop, iPhone Home Screen web app).
- iPhone Safari tabs cannot receive background Web Push and iOS Safari has no vibration API — sound + full-screen alert work while the page is open. Background notifications on iPhone require adding the page to the Home Screen (iOS 16.4+), but the customer UI no longer shows an install tip. In-app browsers (WhatsApp/Instagram) and non-HTTPS links show a short tip; sound still works while the page is open.
- One shared PIN per shop, no CSRF tokens, no per-staff accounts, in-memory rate limits (per Worker isolate, not global).
- **Cloudflare free-tier limits:** Workers Free allows **100,000 dynamic requests/day** (static assets served from CDN do not count); D1 Free allows **5M row reads/day, 100k row writes/day, 5 GB storage**. See *Free-plan request budget* below — the optimized design uses roughly **25–35k dynamic requests/day** at 250 orders/day with two staff tabs, well under the cap. Above that, Workers Paid is a flat **$5/month** (10M requests/month, D1 included) — no per-read billing surprise. In-memory rate limits and the per-isolate shop cache reset on cold starts; D1 is the source of truth.
- **Legacy Firestore:** still on the free Spark tier; when its 50k reads/day quota is exhausted, legacy Netlify functions return `500` until midnight Pacific. Production no longer depends on it.

## Legacy Firestore read/write optimizations (kept under Spark limits; production uses D1)

- **Shop cache:** `getShopById` caches each shop for 30 s per function instance (`SHOP_CACHE_TTL_MS`, set to `0` in smoke tests to avoid cross-process staleness); admin edits invalidate/refresh it.
- **Versioned staff board polling:** every order mutation bumps `board_version` in the day's `daily_stats` doc. `/api/staff/{slug}/board?since=N` reads only that counter doc and returns `{unchanged:true}` when nothing changed; today's orders are re-read only when the version differs. Stats are computed from the same orders query (no duplicate query). The staff page embeds `data-board-version` so even the first poll is cheap.
- **Throttled presence writes:** customer status polling only updates `last_seen_at` when it is older than 30 s (and reuses the order already read instead of querying by token again).
- **No secret in the function bundle:** `db.js` reads credentials only from `FIREBASE_SERVICE_ACCOUNT` or `GOOGLE_APPLICATION_CREDENTIALS`; Netlify's bundler no longer traces `firebase-service-account.json` into `api.zip`.
- Keep `firebase-service-account.json` secret; it is gitignored, stays only on this PC, and is stored in Netlify's env as `FIREBASE_SERVICE_ACCOUNT`.
