# Pilot shop brief — Holy Smash Burger (Mecca St / Dawood)

**Pilot status:** the manager we met in the Dawood district is ready to use the app. Brand and public details below are from public listings (checked 25 Dec 2026); confirm with the manager before printing anything.

**Note:** `https://www.holysmash.net/` was fetched on 25 Dec 2026. Details below come from the official site, public search results, Careem, the App Store listing and business listings. Ask the manager for the current menu / links / Google review link.

---

## 1. Brand and location

| Item | Detail | Source |
|---|---|---|
| Brand | **Holy Smash Burger** / **هولي سماش برجر** (public listings also show “Holy smash burger”) | Careem, App Store, listings |
| Concept | Street-style smash burgers + hand-breaded chicken tenders, loaded fries, signature Holy Sauce | App Store, Careem |
| Address | Mecca St., Amman (Dawood district / Tla' a Ali area per listings), 11821 | Exa listing, Top-Rated listing |
| Coordinates | 31.97384, 35.84103 | Exa listing |
| Phone | +962 7 9575 1055 (public listing — verify) | Exa / Top-Rated |
| Hours | ~12:00 PM – 1:00 AM; Thu until 2:00 AM; Fri 1:30 PM – 2:00 AM (per one listing) | Top-Rated listing |
| Rating | 4.8 (771 ratings on Careem; 194 Google reviews on one tracker) | Careem, Top-Rated |
| Website | holysmash.net | official site |
| Linktree | linktr.ee/holysmashburger.jo | Exa listing |
| Facebook | facebook.com/761143250424790 | Exa listing |
| Delivery | Careem, Bites n Bags, own app | search results |
| Own app | **Holy Smash App** — App Store id6758948127: ordering, delivery/pickup, live tracking, loyalty, AR/EN | App Store |

**Brand colours / logo:** captured from holysmash.net (see section 2 below) and already applied to the customer and staff pages. The site's “Find Us” link (`https://maps.app.goo.gl/v9PTYpwKX47pBDcK6`) resolves to `31.9738261, 35.8409539`; the canonical Google Maps place URL uses `31.9738477, 35.8410213`.

---

## 2. Brand identity (from holysmash.net, captured 25 Dec 2026)

- **Colours:** deep red `#9D2235`, dark red `#7E1B2A`, cream `#FBF6EE`, ink `#2A1416`, white `#FFFFFF`.
- **Logo:** stacked “HOLY / SMASH / BURGER” heavy serif wordmark with squiggle lines between lines; red-on-light and white-on-red versions (`logo-red.png`, `logo-white.png`, red square app icon).
- **Fonts on site:** Anton (condensed display), Archivo (body), Fraunces (italic serif tagline), DIN Arabic for Arabic.
- **Vibe:** bold street smash-burger joint — white nav with small red logo, red wavy divider under header, deep-red hero with large white logo, white pill buttons, food photography, “Street Smash Burger & Crunchy Chicken Tenders”.
- **Applied in BalaWait customer screen (theme `holysmash`):** red/cream/ink palette, official red logo on light cards and white logo on red ready/rating cards, red wavy divider motif, Anton numbers, heavy Cairo Arabic headings, small “Powered by BalaWait” footer. Assets live in `app/public/brands/holy-smash/`.

## 3. Menu and price points (public Careem menu)

Useful for understanding ticket size and prep expectations, not for the app (no order summary in our flow).

- **Holy Burger** — single 3.75 JOD (sand) / 5.25 (meal); double 5.25 / 6.65; triple 6.65 / 8.15.
- **Street Burger** — double patty, double cheddar, pickles, onion, mustard, ketchup; 5.25 sand / 6.65 meal.
- **Tenders Box** — 3 pcs 4.35; 4 pcs 6.00; 5 pcs 6.85.
- **Loaded fries** — Holy Fries 5.60; Street Fries 4.20; Jalapeno Cheezy Fries; plain fries 1.65.
- **Sauces** — 0.65–0.85; **Drinks** — 0.65–0.95.

**Implication:** average ticket ~4–8 JOD. Smash burgers are made to order; a 7–10 minute pickup ETA is plausible, but confirm with the manager what ETA to show on the customer screen (currently seeded as **8 minutes** in `holy-smash`).

---

## 4. Digital setup — what this means for us

- Holy Smash already has its **own ordering app** (delivery/pickup/live tracking/loyalty) and delivery listings. They are not digitally naive.
- The manager said the order is confirmed through his **existing POS / original system**. Our app is **separate**: customers scan the QR, enter the order number, opt into notifications, see ETA, get a ready alert, then rate → Google.
- We **do not** replace the POS or the Holy Smash app. BalaWait is the walk-in pickup notification layer.
- Ask which POS/vendor is behind the counter and whether it is the same system as the Holy Smash app.
- **Smart Pager by Jaber Group** (99Grill, Mecca St — same street) is the direct local benchmark. Ask the manager if he knows it, has used it, or was pitched it.

---

## 5. Configured shop in BalaWait (v0.3)

Created by `npm run seed` as the real pilot shop:

| Field | Value |
|---|---|
| Slug | `holy-smash` |
| Arabic name | هولي سماش برجر |
| English name | Holy Smash Burger |
| Staff PIN | `1234` — **change from `/admin` before the dry run** |
| Default ETA | **8 minutes** — change in `/admin` |
| Google Maps URL | canonical place page: `https://www.google.com/maps/place/Holy+smash+burger/@31.9738477,35.8410213,17z/data=!3m1!4b1!4m6!3m5!1s0x151ca1e85b23bd41:0x6dbff9829ad3edf9!8m2!3d31.9738477!4d35.8410213!16s%2Fg%2F11z9b0px7h?entry=ttu&g_ep=EgoyMDI2MTIxNi4wIKXMDSoASAFQAw%3D%3D` (opens the Holy Smash Burger listing directly). If the manager gives a Google Business Profile review link (`https://g.page/r/.../review`), paste it in `/admin`. |

Customer QR: `/s/holy-smash` · Staff iPad board: `/staff/holy-smash` · Stand: `/stand/holy-smash`

---

## 6. What to get from the manager before the dry run

1. **Google review link (optional)** — the app already opens the restaurant's direct Google Maps place page; if the manager prefers the review form directly, get it from Google Business Profile → Ask for reviews (looks like `https://g.page/r/.../review`).
2. **Confirm the Arabic brand name** — هولي سماش برجر vs هولي سماش.
3. **Current ETA** — what should the customer see for in-store pickup at normal vs rush times? (We use one shop default for now.)
4. **POS name + vendor** and whether it prints its own order numbers (they must match what the customer types).
5. **Staff PIN** he wants, and confirmation the iPad stays at the counter.
6. **Order numbers** — do they reset daily? Any prefix/letters (e.g., `A-1042`)? Our lookup currently accepts digits 1–9999 only.
7. **Logo / brand colours** (optional now; for per-shop branding later).
8. **Smart Pager / 99Grill** — does he know it? What did he think?

---

## 7. Open product risks with this shop

- **Order number validation:** without POS integration, BalaWait cannot verify that the number the customer typed is a real order. A typo creates a tracker card; staff can cancel it. Watch during the dry run.
- **ETA accuracy:** a single default ETA (8 min) may be wrong at rush; staff can adjust the shop default, or we add per-order ETA later.
- **Notification reach:** Android/desktop browsers can receive real background push (HTTPS). On iPhone, Safari tabs cannot receive web push unless the page is added to Home Screen; in-page chime/vibrate works while the page stays open. Test on the customers' actual phones.
- **Two digital systems:** Holy Smash's own app may already send pickup alerts. Make sure the counter staff and customers know BalaWait is for the walk-in QR flow, not the Holy Smash app.

---

## 8. Sources

- Careem — Holy Smash Burger, Mecca Street menu: https://www.careem.com/en-jo/food/outlet/holy-smash-burger-1084334/
- Holy Smash App — App Store: https://apps.apple.com/us/app/holy-smash/id6758948127
- Exa business listing (address, coordinates, phone, linktree): https://exa.ai/library/places?ids=b4wvlhdyjd0
- Top-Rated listing (hours, rating, phone): https://www.top-rated.online/cities/%D9%85%D9%86%D8%B7%D9%82%D8%A9+%D8%AA%D9%84%D8%A7%D8%B9+%D8%A7%D9%84%D8%B9%D9%84%D9%8A/place/p/21112853/Holy+smash+burger
- Teen App merchant page (Mecca St, phone, student discount): https://theteenapp.com/ar/merchants/holy-smash/
- Bites n Bags listing: https://bitesnbags.com/place/holy-smash
- Website (did not load from our network): https://www.holysmash.net/
