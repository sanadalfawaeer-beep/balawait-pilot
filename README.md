# BalaWait

The customer notification layer for counter pickup. The café's **original POS confirms the order**; BalaWait is separate and handles only:

**scan QR → enter order number → confirm notifications → see ETA → get notified when ready → rate → Google Maps listing.**

No order summary, no seller order creation, no POS replacement.

**Current pilot shop:** Holy Smash Burger — Mecca St (Dawood district), Amman.

---

## Live HTTPS — Netlify

**https://dorakqr.netlify.app** — Netlify project **`dorakqr`** (site ID `9732a917-542d-40e9-b5ad-792ccf0b2806`, new Netlify account) serving static assets from the CDN and all dynamic routes through one function (`app/netlify/functions/api.js`, wrapped with `serverless-http`).

- Customer (Holy Smash): https://dorakqr.netlify.app/s/holy-smash
- Staff chooser: https://dorakqr.netlify.app/staff → pick **هولي سماش برجر** (PIN `1234`)
- Admin: https://dorakqr.netlify.app/admin (`ADMIN_PASSWORD` set in Netlify env)
- Deploy: `npx netlify-cli@latest deploy --build --prod --skip-functions-cache`
- Site env (production, set via CLI): `FIREBASE_SERVICE_ACCOUNT` (secret JSON), `FIREBASE_PROJECT_ID=balawait-pilot`, `PUBLIC_BASE_URL=https://dorakqr.com`, `SESSION_SECRET`, `ADMIN_PASSWORD`, `NODE_ENV=production`.
- `web-push` is pinned to **3.6.7** (CommonJS) because Netlify Functions' Node runtime cannot `require()` the ESM-only 4.x package.
- `netlify.toml` uses repo-root-relative paths: `publish = "app/public"`, `functions = "app/netlify/functions"`, `command = "npm install --prefix app"`, and redirects `/*` → `/.netlify/functions/api/:splat` (static files win before the redirect).
- The old Render service `srv-dcmq285g1s2s73aelqr0` has been deleted.

**Custom domain `dorakqr.com` — pending release:** the domain is still registered to the old Netlify account (site `48368a83-70ae-47c3-8b21-729d5833b61d`) and its DNS still uses old Netlify nameservers (`dns1-4.p08.nsone.net`), so the new account cannot claim it (`custom_domain is owned by another account`). Once the old account removes the domain (or Netlify support releases it after TXT ownership verification), attach it to the new `dorakqr` site and point Namecheap DNS at Netlify. The old static DorakQR landing page is on that old account and is not touched by the new deployment.

**Database:** **Google Firestore** (Firebase/GCP project `balawait-pilot`, region `eur3`, Native mode). All data — shops, orders, daily counters, push subscriptions, VAPID settings — persists in Firestore across function cold starts and deploys. Spark free-tier limits (50k reads / 20k writes per day) apply; see *Firestore read/write optimizations* below. Enable Blaze billing for production reliability — at one-café volume the bill is typically $0–1/month.

## Run it locally

Requires the Firebase service-account key (gitignored at `C:\Users\user\balawait\firebase-service-account.json`) passed explicitly through env — either `FIREBASE_SERVICE_ACCOUNT` (full JSON) or `GOOGLE_APPLICATION_CREDENTIALS` (path to the file). The app no longer reads a hard-coded local key path, so Netlify's function bundler cannot trace and upload the secret file.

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
| `/s/rabieh` · `/staff/rabieh` | Demo café (PIN `1234`) with 3 sample orders |
| `/admin` | Admin — create/edit shops, PIN, ETA, Google review URL; default password `balawait-admin` |
| `/o/{token}` | Customer ETA / ready / rating page |
| `/api/staff/{slug}/board` | Live board fragments (4 s polling while visible, `?since=version` returns lightweight `unchanged` unless orders changed, immediate on focus, staff session) |
| `/api/orders/{token}` · `/api/orders/{token}/rate` | Customer status JSON · save rating, return Google URL |
| `/api/push/key` · `/api/push/subscribe` · `/sw.js` | Web Push key, subscription storage, service worker |
| `/staff/{slug}/manifest.webmanifest` · `/s/{slug}/manifest.webmanifest` | Per-shop PWA manifests |

`npm run seed` creates two shops in Firestore (project `balawait-pilot`):

- **`holy-smash`** — هولي سماش برجر / Holy Smash Burger, PIN `1234` (temporary), ETA **8 min**, Google link set to the restaurant's direct Google Maps place page (`https://www.google.com/maps/place/Holy+smash+burger/@31.9738477,35.8410213,17z/...`). No fake orders.
- **`rabieh`** — demo café with #1 preparing, #2 ready, #3 collected.

---

## How it works

### Customer

1. Scans the static QR → enters the order number (digits, 1–9999). The lookup POST always answers with a 303 redirect (Post/Redirect/Get): active orders go to `/o/{token}?step=notify`, errors go back to `/s/{slug}?err=...`, so refreshing any customer screen never resubmits a form or lands on an error page.
2. BalaWait opens a tracking record for that number today (`preparing`, ETA = shop default). It appears on the staff iPad board within ~4 s (or immediately when the board regains focus/refreshes).
3. **Alert-permission screen:** «اسمح لنا ننبّهك» with one big button «اسمح بالصوت والاهتزاز» / “Allow sound & vibration” (a real `<button>`, disabled until JS is attached, so an early tap can never skip it). Tapping it unlocks audio inside the tap, **plays a short test ring and vibrates immediately**, then — when supported — asks for browser notification permission and subscribes to Web Push (the server sends a welcome push). There is no skip button. Sound + vibration work whether or not notification permission/push succeeds; tips explain any browser limits. Refreshing `/o/{token}?step=notify` while the order is still preparing reloads this screen; once the order is ready (or the customer already confirmed and the URL is `/o/{token}`), a refresh lands on the ready/status screen.
4. **ETA screen:** order number, «قيد التحضير», live countdown «~8 دقائق», ready-by time, alert status. When the expected ready time passes and the order is still preparing, the ETA switches to **«أكثر من الوقت المتوقع» / “Taking longer than expected”** with «كان المتوقع يجهز حوالي HH:MM» / “Expected around HH:MM” instead of counting down to “under 1 minute”. If the customer reloads the page while waiting, a one-tap «فعّل صوت التنبيه» / “Turn on alert sound” button unlocks audio again.
5. **Ready:** staff tap «جاهز» → the page switches to the red «طلبك #N جاهز» screen (with a «رقم الطلب» / “Order number” label above the big order number), rings a loud layered 8-pulse chime and vibrates every 2.4 s for up to 25 s (with «إيقاف الصوت» / “Stop sound” and «رنّ التنبيه» / “Ring alert” controls). Collecting, cancelling or undoing the order stops the alert. On supported platforms Web Push is also sent with the order number in the title and body, in the customer's language with the shop's icon.
6. **Rating:** staff tap «تم التسليم» (or customer taps «استلمت طلبي — قيّم تجربتك» on the ready screen) → 1–5 star screen → rating stored → short thank-you → **redirect to the shop's direct Google Maps place page** (e.g. Holy Smash Burger's listing, not a Google search).

### Staff (iPad-first)

- `/staff` shows a **shop chooser** listing every restaurant/café in the database; picking one goes to `/staff/{slug}`.
- **Arabic / English toggle** on all staff screens: chooser (`/staff`), PIN login and board. It uses the same `bw_lang` cookie as the customer UI (`/lang/en?next=...`); the staff board and `/api/staff/{slug}/board` fragments render in the selected language (LTR + English labels, buttons, stats, messages, and JS strings for Online/Offline and sound toggle).
- Enter the shop PIN → the login screen and board adopt that shop's visual identity (for Holy Smash: red/cream palette, Holy Smash logo, Anton/Cairo, red/ink action buttons, `Powered by BalaWait` footer). `/staff` chooser and `/admin` stay in BalaWait branding.
- **Bigger logos on staff UI:** Holy Smash header logo 66px (52px phone), login logo 148px (132px phone), larger BalaWait brand and shop logos on the chooser. The restaurant name and live Online/Offline pill sit directly beside the logo in the staff board header; the remaining controls (sound, customer view, QR poster, language, logout) sit on the opposite side (or the row below on phones).
- Orders appear automatically when customers enter their numbers (board polls every 4 s while visible; hidden tabs pause and refresh immediately on focus/visibility); new cards highlight and can chime (optional sound toggle).
- Two columns: **قيد التحضير** and **جاهز**; collapsed **خلصت اليوم** list with ratings.
- Actions: **جاهز**, **تم التسليم**, undo within 30 s, cancel.
- Stats: today's tracked orders, preparing, ready now, median prep, on-time %, QR scans.
- Works as an iPad Home Screen web app (per-shop manifest + icons).

### Holy Smash customer branding

Shop `holy-smash` uses the **`holysmash` customer theme** (set in `/admin` → Edit shop → Customer theme):

- Official Holy Smash logo (red on light cards, white on the deep-red ready/rating cards), wavy red/white divider, red `#9D2235` / dark red `#7E1B2A` / cream `#FBF6EE` / ink `#2A1416`, heavy Cairo Arabic headings, Anton numbers, small “Powered by BalaWait” footer.
- Customer-facing manifest uses the red Holy Smash theme and icons; `/s/holy-smash` adds to Home Screen as “Holy Smash Burger”.
- Brand assets live in `app/public/brands/holy-smash/` (`logo-red.png`, `logo-white.png`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`).
- Staff login and staff board also use the `holysmash` theme (logo, colours, fonts); the `/staff` chooser and `/admin` stay in BalaWait branding.

### Customer languages (Arabic / English)

Customer screens — lookup, notification confirmation, ETA, ready, rating — have a pill toggle above the card (`English` on Arabic pages, `العربية` on English pages). Arabic (RTL) is the default; choosing English sets a `bw_lang` cookie, switches to `dir="ltr"`, uses `name_en` for the shop, and translates the customer copy, ETA formatting and dynamic JS messages (chime/ready states, rating thanks, page titles). Switching language on the notification step keeps the order context (`/o/{token}?step=notify`), and on the status page keeps `/o/{token}`. The `/staff` chooser, staff login and staff board have the same English/Arabic toggle; `/admin` remains English-only.

### Alerts — sound, vibration, and Web Push

- **Sound + vibration (primary in-page alert):** browsers have no separate “sound permission” dialog; they only require a user tap to unlock audio. The confirmation screen is that explicit permission ask. Pressing it synchronously creates/resumes the `AudioContext` inside the tap, plays a loud two-note test chime and vibrates (`navigator.vibrate([140, 80, 140])`), **immediately reveals the ETA screen and starts polling**, and only then attempts browser notification permission + Web Push **in the background** (status text upgrades to “Alerts are on” when push succeeds; a slow/stalled push service or ignored notification prompt can never block sound alerts). Push sends have a 6 s timeout server-side so staff actions and subscribe calls cannot hang. When the order becomes ready the page rings a **loud layered 8-pulse chime** (triangle + lower square body + bright octave at 988 / 1319 Hz, routed through a `DynamicsCompressor` with a 2.8× master boost) and vibrates (`[320, 140, 320, 140, 620]`) every 2.4 s for 25 s, with «إيقاف الصوت» and «رنّ التنبيه» buttons. `navigator.audioSession.type = 'playback'` is set on iOS Safari so alert tones play like media; Android Chrome supports vibration, **iOS Safari has no vibration API** (sound + full-screen alert still work while the page is open). Actual loudness still depends on the phone's media volume — the app now drives the Web Audio output near its digital limit.
- **Keep the page open:** the ETA page holds a screen wake lock while visible and polls every 5 s (20 s hidden) so the in-page ring fires promptly; if the customer closes or backgrounds the page, in-page sound stops and only Web Push can reach them. Reloading the ETA page requires one tap on «فعّل صوت التنبيه» because browsers only unlock audio from a gesture.
- **Web Push (background notification, when supported):** Android Chrome, desktop browsers, iOS Home Screen web apps (iOS 16.4+), over **HTTPS** or localhost. VAPID keys are generated once and stored in `settings`, or set via `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`.
- **End-to-end confirmation on enable:** after saving the subscription, `POST /api/push/subscribe` (with `test: true`) sends a welcome push (`التنبيهات مفعّلة ✓` / `Notifications are on ✓`) through the exact same Web Push path used for ready alerts. If that test fails, the customer stays in sound + vibration mode with a tip instead of a false “push is on”.
- **Subscription hygiene:** before subscribing, the client checks whether an existing subscription was created with a different VAPID key and refreshes it; if `PushSubscription.toJSON()` is unavailable, `getKey()` buffers are converted to base64url correctly.
- **Language + branding:** the tracking order stores the customer's language (`lang`), so ready and welcome pushes are Arabic or English; the payload carries `icon`/`badge` (Holy Smash red icon for the `holysmash` theme), `dir`, `lang`, and Android `vibrate`. Tapping the notification opens/focuses `/o/{token}`.
- **iPhone Safari tab (normal QR scan):** sound + full-screen alert work while the page stays open; vibration isn't available in Safari. Apple does not allow Web Push in a Safari tab, so background notifications only work if the customer adds the page to their Home Screen — the customer UI **does not show any Add-to-Home-Screen tip or nag**.
- **Other tips:** in-app browsers (WhatsApp/Instagram/etc. → open in Chrome/Safari), non-HTTPS connections, browsers without Notification/Push, blocked permission, dismissed prompt, or a failed server test push. Sound + vibration keep working in all of these while the page is open, except where the browser has no audio/vibration support at all.
- Push subscriptions are removed on collect/cancel; expired endpoints (404/410) are cleaned automatically. Staff board events log `push_subscribed` and `ready_push` (`total`/`sent`/`failed`) for diagnostics.

### ETA

Uses the shop's **default ETA** (`default_eta_min`, editable in `/admin`) copied to each tracking order. Per-order ETA / POS-provided ETA is a later addition.

---

## Verify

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
  app/          Node 24 + Express 5 + @google-cloud/firestore + web-push app (no build step)
  research/
    holy-smash-brief.md        public brand/menu info + dry-run checklist for the pilot shop
    smart-pager-competitor.md  Smart Pager (Jaber Group, 99Grill, Mecca St) teardown
  README.md
```

The earlier project folder `C:\Users\user\cafe-status-demo` is kept untouched as an archive and is not used by this project.

---

## Before the pilot

1. Replace the temporary **PIN** for `holy-smash` in `/admin`; confirm the Arabic/English brand names, the ETA, and that the Google link opens the restaurant's Google Maps place page directly (currently the canonical place URL `https://www.google.com/maps/place/Holy+smash+burger/@31.9738477,35.8410213,17z/...` — swap in a Google Business Profile review link `https://g.page/r/.../review` from the manager if he prefers).
2. Netlify site `dorakqr` is live at `https://dorakqr.netlify.app` with the production env vars listed above. After `dorakqr.com` is released from the old Netlify account: add it as the custom domain on the new site, point Namecheap DNS to Netlify, and verify HTTPS at `https://dorakqr.com`. After DNS moves, push subscriptions from the old Render origin do not carry over (new origin needs new subscriptions).
3. Test on the manager's iPad (Safari → Add to Home Screen) and on customer phones (Android + iPhone).
4. Get the **POS name/vendor** (no replacement — only for order-number validation and real ETA later) and ask whether he knows Smart Pager at 99Grill.
5. Confirm the final logo/brand colours (the current theme already uses the official Holy Smash red/cream/logo).

## Known limits

- No POS validation: any number 1–9999 creates a tracker card; staff can cancel wrong/prank cards.
- No per-order ETA, no repeat-ring button, no auto-expiry, no low-rating gating (all ratings redirect to Google).
- No seller order creation, no order items, no WhatsApp/phone capture.
- Customer and staff UIs are Arabic-first with an English toggle; `/admin` remains English-only.
- In-page sound + vibration require the order page to stay open (screen wake lock is held while visible). If the page is closed/backgrounded, only Web Push can deliver the ready alert (Android Chrome, desktop, iPhone Home Screen web app).
- iPhone Safari tabs cannot receive background Web Push and iOS Safari has no vibration API — sound + full-screen alert work while the page is open. Background notifications on iPhone require adding the page to the Home Screen (iOS 16.4+), but the customer UI no longer shows an install tip. In-app browsers (WhatsApp/Instagram) and non-HTTPS links show a short tip; sound still works while the page is open.
- One shared PIN per shop, no CSRF tokens, no per-staff accounts, in-memory rate limits.
- Firestore is on the free Spark tier; when its daily quota is exhausted, functions return `500` with `RESOURCE_EXHAUSTED: Quota exceeded` until midnight Pacific Time. Firestore security rules are not used because all access is server-side via the service account. For production, upgrading the project to Blaze is recommended.

## Firestore read/write optimizations (kept under Spark limits)

- **Shop cache:** `getShopById` caches each shop for 30 s per function instance (`SHOP_CACHE_TTL_MS`, set to `0` in smoke tests to avoid cross-process staleness); admin edits invalidate/refresh it.
- **Versioned staff board polling:** every order mutation bumps `board_version` in the day's `daily_stats` doc. `/api/staff/{slug}/board?since=N` reads only that counter doc and returns `{unchanged:true}` when nothing changed; today's orders are re-read only when the version differs. Stats are computed from the same orders query (no duplicate query). The staff page embeds `data-board-version` so even the first poll is cheap.
- **Throttled presence writes:** customer status polling only updates `last_seen_at` when it is older than 30 s (and reuses the order already read instead of querying by token again).
- **No secret in the function bundle:** `db.js` reads credentials only from `FIREBASE_SERVICE_ACCOUNT` or `GOOGLE_APPLICATION_CREDENTIALS`; Netlify's bundler no longer traces `firebase-service-account.json` into `api.zip`.
- Keep `firebase-service-account.json` secret; it is gitignored, stays only on this PC, and is stored in Netlify's env as `FIREBASE_SERVICE_ACCOUNT`.
