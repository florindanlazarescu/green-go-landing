# Domain

> High-level context for an LLM adding a feature. Terms are the exact identifiers used in code; UI/docs text is
> Romanian. Inferences are marked ⚠️.

## What This System Does (in business terms)

GreenGO is a local food-delivery service for the Greenfield neighbourhood in Bucharest. Customers order from
partner restaurants ("merchants", „parteneri”) in an **external** app (`app.green-go.ro`). Card payments go through
Stripe, with one Stripe Connect account per restaurant. This repo does not take orders. It has two separate
bounded contexts, deployed independently:
- **Landing / launch site** (green-go.ro, Worker `production-worker`): the marketing page with the live merchant
  list, open/closed state and today's promotions; a partner contact form; cookie consent; the pre-launch teaser
  `/lansare/` with a launch **waitlist** (înscrieri); QR short-links with scan counting; and key-protected admin
  pages for the waitlist and QR links.
- **Business dashboard** (Worker `greengo-dashboard`, private behind Cloudflare Access): every address listed in
  `PARTNER_EMAILS` (`admin`) sees Stripe revenue (gross/net/refunds/fees), customer recurrence, restaurant
  earnings, activity by hour×weekday, forecasts/goals/holiday schedules, and „Comenzi LIVE” (today's payments,
  in-progress deliveries and courier availability read from the GreenGO backend). There is also an offline "PC copy"
  mode, rebuilt from a downloaded snapshot.

## Glossary (key terms)

| Term | Definition | Notes |
|------|-----------|-------|
| `waitlist` / înscriere | Pre-launch signup: email, optional phone, consent timestamp, UTM `source`, `country` | D1 table; `UNIQUE(email)` (lowercased) |
| `LAUNCH_AT` / lansare | Launch instant. Before it, `/` redirects to `/lansare/` | `wrangler.toml`; `?preview` bypasses |
| `qr_links` / `qr_scans` | QR short-link (`/qr/<slug>` → destination) and its scan events | slug immutable; `active` flag |
| `EXPORT_KEY` | Shared bearer secret for the landing admin/export APIs | No user accounts on the landing side |
| Merchant / restaurant / partener | Restaurant in the external app (`/api/merchant/name`) | ⚠️ INCONSISTENT: on the landing side it is the app merchant id; in the dashboard it is a hashed Stripe Connect account (`rid`) |
| Promotion | Active discount (`discountPercent`, `scope` ALL/CATEGORY/ITEM, `schedules[{dayOfWeek}]`) | External DTO, `/api/promotions/active` |
| `admin` | Dashboard role of every address listed in `PARTNER_EMAILS` (case-insensitive) | `dashboard/cloud/access.mjs`; anyone else is denied. `OWNER_EMAIL` and the `partner` role are no longer used |
| `snapshot` | Aggregated revenue report: `end`, `partialDay`, `days[]`, `contacts[]`, `refreshed`, `syncedAt` | Durable Object key; validated by `dashboard/report.mjs` |
| `days` / plăți | Per-Bucharest-day payment aggregates: `n`, `gross`, `refunds`, `fees`, `s1`–`s4` basket bands, `hours`, `amounts` | Built by `sql/plati.sql` or `cloud/direct.mjs` |
| `contacts` / clienți | Anonymous customer-recurrence groups (counts only) | `sql/clienti.sql`; no identities |
| Customer | A distinct normalized email on Stripe charges | Not a modelled entity; stored only as a hash |
| Order / comandă | Only `metadata.order_id` on a Stripe charge | The order entity lives in the external app |
| `app` / `appBack` | GreenGO commission / commission refunded, per restaurant-day | `restaurantFacts`, `restaurantBook` |
| bani | RON minor units. All money is an integer number of bani, RON only | `cloud/direct.mjs` |
| Delivery / „comandă în lucru” | Active order from the backend: `orderId`, `status`, courier, `deadline` | `cloud/deliveries.mjs` |
| Courier / curier | Declared availability: an Admin-only roster `{id,name,available}` (shown as shortened name + Disponibil/Indisponibil) or the public count as fallback | `cloud/couriers.mjs`; polled every 60 s, the roster is stale after 90 s |
| `forecast` / previziuni | Owner settings: `goals`, `schedules` (holiday rules, „Program de sărbători”), `capacity` („Ritm orar”), frozen `history`/`monthly`/`annual` | `cloud/forecast.mjs`, engine `src/forecast.mjs` |
| `Jobs` / `LiveJobs` | Sync runners. `Jobs` = SQL-only mode; `LiveJobs` = `direct` or `live` mode (`direct`/`audit`/`menu` tasks) | Selected in `cloud/worker.mjs`; see State Machines |
| `unverified` | Count of a restaurant-day's charges that have no `metadata.order_id`. They are included in the sums but not in `orders` | `cloud/restaurants.mjs`; UI „plăți fără cod de comandă” |
| `missing` | Count of a restaurant-day's charges whose fees, commission or reversals are not yet confirmed. When it is >0, `net` is null | UI shows „—” / „în curs de confirmare” |
| Trigger | What started a sync: `hourly`, `manual`, `webhook` | Recorded in `state.history` |
| Failure codes | `STALE`, `TIMEOUT`, `DISABLED`, `INCOMPLETE`, `QUERY_FAILED`, `STRIPE_ACCESS`, `FAILED`, `WAIT` | `WAIT` = manual rate limit (HTTP 429) |
| reconciliation | Daily check at 12:00 of Stripe SQL totals against direct API totals for closed days | `cloud/reconcile.mjs` |

## Core Business Rules

**Landing (`src/worker.js`; rules live in the route handlers, not in a shared module)**
- A waitlist signup MUST have explicit consent, a valid email (≤254 chars), and, if a phone is given, 8–15
  digits. The request must be same-origin. A honeypot hit returns a fake success. A duplicate email is a no-op
  that returns `duplicate:true`.
- A welcome email is sent ONLY for newly inserted rows. The team is notified through the app's `/api/email`.
- Admin/export APIs (`/api/waitlist/subscribers`, `/api/waitlist/export`, `/api/qr…`) MUST present
  `Authorization: Bearer <EXPORT_KEY>`. It is compared as a SHA-256 digest in constant time.
- A QR scan is counted ONLY for an active link, a GET request and a non-bot user agent. An inactive link
  redirects to the default download URL. UTM parameters are appended only for green-go.ro destinations. A QR link
  MUST have a `name` and an http(s) `destination` of ≤2000 chars (`qrCleanDestination`).
- A merchant card shows „În curând” if `isComingSoon`; „Închis” if `isTempClosed` or outside `openingHours`
  (Bucharest time); otherwise it is open (`merchants.js`). Promotions appear only on a matching Bucharest weekday.
- The partner form requires an empty honeypot and at least 3 s of fill time.

**Dashboard (`dashboard/cloud/*.mjs`, `dashboard/report.mjs`)**
- Every request MUST carry a valid Cloudflare Access JWT (RS256; aud/iss/exp checked). The role comes only from
  the signed email (`access.mjs`). Data APIs also require `X-Green-Go: 1` and the same origin.
- Only `admin` CAN refresh, save forecast settings or download `/api/snapshot`; every listed address is `admin`.
- A payment counts toward gross ONLY when the charge is `succeeded` AND `captured`, in RON, on its Bucharest
  calendar day. Refunds and disputes attach to the ORIGINAL charge day. Net = gross − refunds − Stripe fees. A fee
  counts only if the balance-transaction amount and currency match.
- Days that are already closed can still change, but only through the Stripe webhook events listed in
  `EVENT_TYPES` (`cloud/webhook.mjs`):
  - `charge.succeeded`, `charge.updated`, `charge.captured`, `charge.failed`, `charge.refunded`
  - `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`
  - `refund.created`, `refund.updated`, `refund.failed`

  Each event only bumps `revision`; the amounts are always re-read from Stripe, never taken from the payload.
- Metric definitions live in THREE places that MUST agree: `sql/plati.sql`, `cloud/direct.mjs` and
  `report.mjs` (validation). `cloud/reconcile.mjs` checks them daily.
- Restaurant net = gross − refunds − transfers sent + recovered + `app` − `appBack` − fees (`cloud/restaurants.mjs`).
  - `unverified` counts charges without a `metadata.order_id`. They count toward the sums but not toward `orders`.
  - If fees, `app` or `appBack` are unknown, `net` is null and `missing` is >0, and the UI shows „—”.
  - Net is NEVER estimated. It is either exact, or an adjustment that keeps earlier reversals when new payments
    have arrived since the last SQL book, or null.
- Snapshot invariants: `s1..s4` sum to `n`; refunds ≤ gross; missing fees ⇒ `fees=0`; days are contiguous;
  `end` = yesterday and `partialDay` = today (`report.mjs`).
- **No-regression publish guard** (`readyToPublish`, `report.mjs`): a snapshot is NEVER replaced by one with an
  older `end`/`refreshed` or a smaller per-day n/gross/identified/contacts. `restaurantBook` follows the same rule.
- Syncs run hourly between 12:00 and 22:00 Bucharest time. A manual refresh is rate-limited to once per 60 s
  (`WAIT`). A run times out after 12 min.
- Forecast settings are limited to: capacity 0.1–20, ≤800 schedule rules, ≤120 monthly goals, payload ≤64 KB.
  A save with a stale `version` returns 409.
- Privacy: client names and emails live only in Worker memory. Charge, customer and account ids are SHA-256
  hashed. The SQL exports contain no identities.

## Implicit Rules

- „CORECȚIE TEMPORARĂ”: a hard-coded override of merchant names and logos in `merchants.js`, meant to stay until
  the app database is fixed. ⚠️ No owner and no removal criterion.
- The 2027 budget and targets in `dashboard/src/greenfield.mjs` are fictitious ("public example only") yet sit
  next to measured data. Do not treat them as a real budget.
- Free delivery is assumed only for the Dec-2026 pilot (`greenfield.mjs`).
- Signup is NOT atomic: the D1 insert, then the team notification (502 on failure, row kept), then the welcome
  email. A client retry then gets `duplicate` and never receives the welcome email.
- QR daily stats use a fixed `+2 hours` offset, so they are wrong during summer time (EEST, +3).
- Bucharest-time handling is a convention duplicated in about 10 files (`Intl.DateTimeFormat` with
  `Europe/Bucharest`). There is no shared helper.
- The consent choice expires after 180 days and the banner is shown again (`consent.js`).
- `Jobs` treats a run as still active for 15 min (`jobs.mjs`), although a run times out after 12 min. Between
  minute 12 and minute 15 a trigger only gets `running:true`.
- `PARTNER_EMAILS` has to be kept in step with the Cloudflare Access policy by hand. Both must allow an email,
  otherwise the user is denied.
- `forecast.revised2027` is the 2027 annual projection, captured once from a December 2026 report via
  `greenfield.mjs`. It sits next to the immutable original annual model, which is the illustrative budget.

## State Machines

- **Launch gate** (enforced, but stateless): a clock check against `LAUNCH_AT`. Before launch, `/` 302-redirects
  to `/lansare/` (UTM kept; `?preview` bypasses); after launch the normal site is served (`src/worker.js`).
- **Waitlist signup** (enforced): new → stored (+ team notify + welcome email) | duplicate → no-op | honeypot →
  fake success. The client remembers the signup in localStorage `greengo_launch_signed`.
- **QR link** (enforced): `active` ⇄ inactive. The slug never changes.
- **Delivery status** (read-only, owned by the external app): `ACCEPTED`/`IN_PROGRESS` → „În pregătire”;
  `READY_TO_PICK` → „Gata de ridicare”; `PICKED_UP` → „În livrare” (`deadline` becomes null). A delivery is late
  when now > its pickup deadline. This repo only maps statuses; it never transitions them.
- **Stripe charge** (as counted): `succeeded && captured` → payment; `failed` → `failed`; anything else →
  `other_n`. Stripe is the system of record.
- **Runner / sync mode** (chosen from env when the Durable Object is constructed, `cloud/worker.mjs`, `live.mjs`):
  - **SQL-only** (`Jobs`): used when `directEnabled` is false. Only the SQL snapshot is available. `/api/orders`
    and `/api/customers` return null/503, forecast saving returns 503, the forecast dashboard falls back to the
    plain snapshot, and webhooks are `DISABLED`. ⚠️ Probably legacy.
  - **direct** (`LiveJobs`): used when `directEnabled` is true, i.e. `available` (Access configured and a Stripe read key is set) plus a direct key (`STRIPE_DIRECT_KEY`, `rk_live_…`).
    Stripe is polled; there are no webhooks, and the
    `/stripe` route returns 503.
  - **live**: `liveEnabled` = direct mode plus a webhook signing secret (`whsec_…`). Webhooks bump `revision`.
  - `/api/status` reports `mode` as `live` or `direct`.
- **Sync job (`Jobs`, SQL mode)** (enforced): idle → start(`hourly`|`manual`) → queries started → polling (back-off
  5 s×attempt, ≤20 s) → publish, or a failure code. On `INCOMPLETE` there is one automatic re-query.
- **Live mode (`LiveJobs`)** (enforced): three independent tasks share one Durable Object alarm:
  - `direct` re-reads all charges (retries after 5/15/60 s).
  - `audit` runs the 12:00 reconciliation → `reconciliation{at,ok}`.
  - `menu` reads the restaurant book → `restaurantVersion`, or `restaurantError`.

  Webhooks bump `revision`. If `revision` changes during a read, another read is queued.
- **Forecast settings** (enforced): optimistic `version`. A stale save → 409; a successful save bumps
  `state.forecastVersion`. Tomorrow's estimate is frozen into `history` after 21:00. Published `monthly`/`annual`
  references are immutable.
- **Consent** (client-only): unset → banner → stored choice → expires after 180 days → asked again.

## Bounded Contexts

- **Landing** (`src/worker.js`, root static pages, `lansare/`, `administrare/inscrieri/`, `qr-admin/`, `Legal/`).
  Its language is marketing and launch: înscrieri, lansare, merchants, promotions, QR. It uses D1 `DB` directly
  from the route handlers, with no repository layer.
- **Dashboard** (`dashboard/cloud/*.mjs` backend, `dashboard/src/*.js` UI, `dashboard/sql/*.sql`). Its language
  is finance and ops: plăți/`days`, clienți/`contacts`, restaurante, comenzi, livrări, curieri, previziuni,
  brut/net/rambursări/comisioane. It persists only through the Durable Object `GreenGoStore`.
- The two contexts share no code, data or credentials. Their only common dependency is the external app API
  (`app.green-go.ro`). The language shifts at that boundary: "merchant" means the app merchant id on the landing
  side but a hashed Stripe Connect account in the dashboard, so the two cannot be joined.
- Main coupling points inside the dashboard:
  - `dashboard/report.mjs` (validation and the publish guard), used by `jobs`, `live`, sync/PC and the tests.
  - The forecast engine `dashboard/src/forecast.mjs`, shared by the browser and the Worker so the frozen „mâine”
    estimate matches the chart.
  - `model.js` globals (`SNAPSHOT`) for every UI view. The UI is concatenated by `build.mjs` rather than imported.
- Business calculations often sit inside large view files (`forecast-view.js`, `app.js`, `restaurants.js`).
  The pure, tested logic is in `cloud/*.mjs`, `report.mjs` and `src/forecast.mjs`, so prefer extending those.
