# BalaWait

The customer notification layer for counter pickup. The café's **original POS confirms the order**; BalaWait is separate and handles only:

**scan QR → enter order number → confirm notifications → see ETA → get notified when ready → rate → Google review.**

No order summary, no seller order creation, no POS replacement.

**Current pilot shop:** Holy Smash Burger — Mecca St (Dawood district), Amman.

---

## Live HTTPS (temporary free Render instance)

**https://balawait.onrender.com** — connected to the public GitHub repo `sanadalfawaeer-beep/balawait-pilot`; auto-deploys on every push.

- Customer (Holy Smash): https://balawait.onrender.com/s/holy-smash
- Staff iPad: https://balawait.onrender.com/staff/holy-smash (PIN `1234`)
- Admin: https://balawait.onrender.com/admin (`ADMIN_PASSWORD` set in Render env)
- Stand: https://balawait.onrender.com/stand/holy-smash

**Important:** this is Render's **free** plan — the filesystem is ephemeral. The Holy Smash shop is recreated on boot, but orders, PIN changes, ETA changes and the Google review URL reset whenever the service restarts or spins down. For a real pilot, either upgrade the service to Starter (~$7/mo) and mount a persistent disk at `/data`, or move the database to Firebase/Firestore. `dorakqr.com` stays on Netlify untouched for now.

## Run it locally

```bash
cd app
npm install
npm run seed
npm start
```

Open `http://localhost:3000`.

| Route | What it is |
|---|---|
| `/s/holy-smash` | Holy Smash customer QR landing page |
| `/staff/holy-smash` | Holy Smash iPad board — PIN `1234` (change it) |
| `/stand/holy-smash` | Printable A6 QR stand |
| `/s/rabieh` · `/staff/rabieh` | Demo café (PIN `1234`) with 3 sample orders |
| `/admin` | Admin — create/edit shops, PIN, ETA, Google review URL; default password `balawait-admin` |
| `/o/{token}` | Customer ETA / ready / rating page |
| `/api/staff/{slug}/board` | Live board fragments (3 s polling, staff session) |
| `/api/orders/{token}` · `/api/orders/{token}/rate` | Customer status JSON · save rating, return Google URL |
| `/api/push/key` · `/api/push/subscribe` · `/sw.js` | Web Push key, subscription storage, service worker |
| `/staff/{slug}/manifest.webmanifest` · `/s/{slug}/manifest.webmanifest` | Per-shop PWA manifests |

`npm run seed` creates two shops in a fresh `app/data/balawait.db`:

- **`holy-smash`** — هولي سماش برجر / Holy Smash Burger, PIN `1234` (temporary), ETA **8 min**, Google review URL set to a temporary Google Maps search. No fake orders.
- **`rabieh`** — demo café with #1 preparing, #2 ready, #3 collected.

---

## How it works

### Customer

1. Scans the static QR → enters the order number (digits, 1–9999).
2. BalaWait opens a tracking record for that number today (`preparing`, ETA = shop default). It appears on the staff iPad board within ~3 s.
3. **Notification confirmation screen:** «فعّل التنبيهات» — unlocks audio, asks for notification permission, subscribes to Web Push when supported. «مش الآن» skips to the ETA screen without notifications (can enable later from the status page).
4. **ETA screen:** order number, «قيد التحضير», live countdown «~8 دقائق», ready-by time, notification status.
5. **Ready:** staff tap «جاهز» → Web Push sent to stored subscriptions → open page switches to the navy «طلبك جاهز» screen, chimes and vibrates (tab title changes).
6. **Rating:** staff tap «تم التسليم» (or customer taps «استلمت طلبي — قيّم تجربتك» on the ready screen) → 1–5 star screen → rating stored → short thank-you → **redirect to the shop's Google review URL**.

### Staff (iPad-first)

- `/staff` shows a **shop chooser** listing every restaurant/café in the database; picking one goes to `/staff/{slug}`.
- Enter the shop PIN → the login screen and board adopt that shop's visual identity (for Holy Smash: red/cream palette, Holy Smash logo, Anton/Cairo, red/ink action buttons, `Powered by BalaWait` footer). `/staff` chooser and `/admin` stay in BalaWait branding.
- Orders appear automatically when customers enter their numbers; new cards highlight and can chime (optional sound toggle).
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

### Notifications — what works where

- **Web Push (real background notification):** Android Chrome, desktop browsers, iOS Home Screen web apps (iOS 16.4+), over **HTTPS** or localhost. VAPID keys are generated once and stored in `settings`, or set via `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`.
- **iPhone Safari tab (normal QR scan):** Apple does not allow Web Push here. The app falls back to in-page mode: audio unlocked on confirm, chime/vibrate/full-screen while the page stays open. If Safari is closed or the phone locks, no alert arrives — a platform limit.
- Push subscriptions are removed on collect/cancel; expired endpoints (404/410) are cleaned automatically.

### ETA

Uses the shop's **default ETA** (`default_eta_min`, editable in `/admin`) copied to each tracking order. Per-order ETA / POS-provided ETA is a later addition.

---

## Verify

With the server running:

```bash
cd app
npm run smoke
```

**83 checks passed** — admin shop create/edit + invalid Google URL rejection, QR SVG, staff auth/board API, lookup → notification screen, tracking order creation/reuse, no order summary, ETA/status API, push key/service worker, subscription validation/storage/cleanup, advance to ready, undo, collect, rating validation/storage/Google redirect URL, cancelled and collected states, Holy Smash customer theme/logo/manifest, themed staff board/login, and the `/staff` shop chooser. The test deletes its temporary shop and orders.

---

## Project layout

```
balawait/
  app/          Node 24 + Express 5 + node:sqlite + web-push app (no build step)
  research/
    holy-smash-brief.md        public brand/menu info + dry-run checklist for the pilot shop
    smart-pager-competitor.md  Smart Pager (Jaber Group, 99Grill, Mecca St) teardown
  README.md
```

The earlier project folder `C:\Users\user\cafe-status-demo` is kept untouched as an archive and is not used by this project.

---

## Before the pilot

1. Replace the temporary **PIN** and **Google review URL** for `holy-smash` in `/admin`; confirm the Arabic brand name and the ETA.
2. Deploy to a **public HTTPS URL** (Node 24 host with persistent disk, e.g. Railway/Render/Fly/VPS) and set `PUBLIC_BASE_URL`, `SESSION_SECRET`, `ADMIN_PASSWORD`, `DATA_DIR=/data`. HTTPS is required for QR codes on cellular and for Web Push.
3. Test on the manager's iPad (Safari → Add to Home Screen) and on customer phones (Android + iPhone).
4. Get the **POS name/vendor** (no replacement — only for order-number validation and real ETA later) and ask whether he knows Smart Pager at 99Grill.
5. Logo / brand colours if the customer page should match Holy Smash instead of BalaWait.

## Known limits

- No POS validation: any number 1–9999 creates a tracker card; staff can cancel wrong/prank cards.
- No per-order ETA, no repeat-ring button, no auto-expiry, no low-rating gating (all ratings redirect to Google).
- No seller order creation, no order items, no WhatsApp/phone capture.
- Arabic-only product UI.
- One shared PIN per shop, no CSRF tokens, no per-staff accounts, in-memory rate limits, no automated backups.
- Built-in `node:sqlite` requires Node 24+.
