# Competitor notes — Smart Pager (Jaber Group)

**Checked:** 25 Dec 2026.
**Sources:**
- Pager card page: https://smart-pager-production.up.railway.app/p/sxpD0Et7kMnRDBzdDBFWnbe5
- Landing page: https://smart-pager-production.up.railway.app/
- POS API docs: https://smart-pager-production.up.railway.app/docs/api

**Why it matters:** it is live at **Mecca St (Dawood)** — the same street as our pilot cluster — and it does almost exactly what we are building.

---

## 1. What it is

**Smart Pager** is a buzzer-replacement product built by **Jaber Group** for its own brands, **99Grill** and **Chicken Dip**. It is not a generic startup landing page: it ships with a customer app, a cashier screen, an admin console and a full POS API.

The pager page we opened (`Pager 2`, 99Grill, Mecca St (Dawood)) was an unlinked card, so it showed the **join fallback**:

> “Follow this order on your phone. Type the invoice number printed on your receipt.”
> Footer: “Mecca St (Dawood) · Powered by Jaber Group”

The landing page explains the normal flow:

> “Customers scan the card on their tray, watch their order come together in their brand’s colors, and their phone rings the moment it’s ready.”
>
> 1. **Link the invoice** — the cashier types the invoice number and picks the pager card handed to the customer.
> 2. **Scan the card** — the customer follows the order live. No app and no account; a phone number is optional.
> 3. **Their phone rings** — tap Ready and the open order page rings right away. Tap Received and the card is free for the next customer.

So it is **not** a static counter QR + typed order number like ours. It is a set of **printed, reusable QR pager cards**, each with its own token/URL. The cashier links an invoice to a card; the customer scans the card. The unlinked card falls back to “type your invoice number”.

---

## 2. Product features observed

### Customer side

- Branded PWA per shop: 99Grill logo, custom brand colours (`#C60000` red, display font, etc.), theme colour, `apple-touch-icon`, manifest generated per brand (`/api/manifest/99grill?l=en`).
- English/Arabic toggle (`?l=ar`), RTL support, safe-area handling, `noindex`.
- Live order page (“watch their order come together in their brand’s colours”); open page rings when Ready.
- Automatic reminders on Ready: 1.5 min and 4 min; optional **OK** acknowledgement on the ready alarm; manual ring again (max 6 alerts, 30 s apart).
- Optional **phone call or SMS** alert via Twilio on branches with phone alerts enabled (the Dawood branch currently has `phoneAlerts: off`).
- Optional customer **pickup/claim code** (branch currently has `requireClaimCode: false`).
- Customer number is optional; if attached, consent is required and the number is encrypted at rest and never returned by the API/webhooks.

### Cashier / admin side

- Cashier screen and admin console exist (`/cashier`, `/admin`).
- Cashier types the invoice number and picks a free pager card.
- Pager card lifecycle: free → preparing → ready → collected/cancelled/expired. One active order per card, one active order per invoice.
- Cards are reused safely: closing an order cancels pending alerts so the next customer never gets the previous customer’s alerts.
- Active orders auto-expire: 6 h while preparing, 2 h while ready.
- Multi-brand/multi-branch (99Grill, Chicken Dip; branch codes such as `jo-mecca-st`, `jo-7th-circle`).

### POS API (`/api/v1`, OpenAPI 3.1)

This is the most mature part and the clearest signal of where the product is going:

- API keys per POS integration, scoped to a branch or a brand; keys are hashed and shown once.
- Create order: `POST /branches/{branch}/orders` with `pager_number`, `invoice_number`, optional `external_id` and customer phone/consent.
- Invoice numbers are normalised (Arabic-Indic digits → 0-9, spaces removed, uppercase).
- Commands: `ready`, `ring`, `collect` (with `direct: true` for counter handover), `cancel` — addressable by order id or by `branch + invoice`.
- `Idempotency-Key` (7 days), `ETag` / `If-Match` optimistic concurrency, `X-Request-Id`.
- Signed webhooks (`HMAC-SHA256` of `timestamp.raw_body`), event feed with cursor replay, event types (`order.created`, `order.ready`, `order.rang`, `order.acknowledged`, `order.collected`, `order.cancelled`, `order.expired`, `order.customer_linked`, phone alert events, etc.).
- Rate limits (600 req/min), 16 KB payload limit, RFC 9457 problem+json errors.

**Tech:** Next.js (App Router), Turbopack, React server components; PWA manifests; hosted on Railway.

---

## 3. Does knowing this help us?

**Yes — a lot.** It does three things:

1. **Validates the thesis in our exact cluster.** A well-resourced local F&B group built and deployed buzzer-free live order tracking at Mecca St (Dawood). The demand is real, and the “no more buzzers” positioning is already being used on the same street.
2. **Shows what “good” looks like.** Brand-themed customer pages, PWA install, live status, ready ringing, unconfirmed/confirmed customer link, reuse safety, POS API. It is a high bar for a two-person team, but most of the customer experience is achievable with our simpler approach.
3. **Clarifies where we should not compete head-on.**

### Where they are ahead of us

- **Per-brand theming** (logo, colours, fonts) on the customer page.
- **POS API** with invoices, webhooks, idempotency and pager-card inventory.
- **Automated phone call/SMS** alerts and repeat ring/reminders.
- **Multi-brand admin**, branch codes and operational history.
- **Already live** with real customers at 99Grill/Chicken Dip.

### Where we can win (our wedge)

- **No physical cards.** Our static counter QR + typed order number needs no cards to hand out, clean, replace or return. The manager we spoke to described a QR in front of the customer and typing the order number — that is our flow, not a pager-card flow.
- **Customer-confirmed order.** Our customer claims and confirms the order; it is not just a passive card scan. This is the manager’s requested behaviour.
- **Independent cafés, not a restaurant group.** Smart Pager is built by Jaber Group for its own brands. It is not obviously a SaaS sold to independent cafés; if it is spun out later, that is a real threat, but today we can serve the independent cafés around UJ/Dawood without competing with their group.
- **iPad-first seller board + WhatsApp fallback.** Their workflow is cashier + pager cards; ours is a simple iPad board with one-tap statuses, undo, and a manual WhatsApp ready message.
- **No POS required (and no POS replacement).** BalaWait is a separate layer keyed by order number; the café's existing POS confirms the order. Their integration story expects POS API access.
- **Price and local support.** 15 JOD/month, first month free, on-site setup, Arabic-first. Their pricing is unknown/not public; as a group tool it may be subsidised.

### What to borrow / check

| Smart Pager feature | Do we need it now? | Note |
|---|---|---|
| Per-shop brand colours/logo on customer page | Later (high value) | Easy: one accent colour + logo URL per shop; makes independent cafés feel it is theirs. |
| PWA install/manifest per shop | **Done** | Manifest + icons added. |
| Ring again button for Ready orders | Later | Simple staff button; their reminder cadence is polished. |
| Claim/pickup code | Optional later | We already planned 4-digit code as optional. |
| Expiry timeouts (6 h / 2 h) | Later | Keeps stale cards/orders out of the board. |
| Customer-linked event | **Done in spirit** | Our `customer_confirmed` event records the confirmation. |
| POS API with idempotency/webhooks | Later | Keep `source` + `external_id` + per-shop token in the data model; build when a POS is identified. |
| Phone call/SMS automation | Not now | Manual WhatsApp is enough for the pilot. |

### Tactical questions for the manager

- Does he know **99Grill / Smart Pager** on Mecca St? Has he used it or been pitched it?
- If yes: what did he like/dislike? It gives us a direct comparison without attacking a competitor.
- If no: do not bring it up; stay focused on his counter.

---

## 4. Bottom line

Smart Pager is a serious, well-built local benchmark — but it is a **pager-card system built by a restaurant group for its own brands**, with a heavy POS API and hardware-ish workflow. Our plan is still different enough: **static QR + typed order number + customer confirmation + iPad board + no POS replacement + 15 JOD/month for independent cafés**.

Do not copy the POS API or buy hardware cards. Keep the core flow simple, add per-shop branding later, and move fast to get the first independent café live before Smart Pager (or a copycat) starts selling to independents.
