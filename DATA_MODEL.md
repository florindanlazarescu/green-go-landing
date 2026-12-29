# Data Model

> Hybrid repo with two units:
> - **Landing** owns a small Cloudflare D1 (SQLite) database, `greengo-launch-waitlist`. Staging uses
>   `greengo-launch-waitlist-staging`, which has no `database_id` in `wrangler.toml` and is auto-provisioned on deploy.
> - **Dashboard** owns no relational DB. It stores JSON values in Durable Object `GreenGoStore` storage and treats
>   Stripe as the system of record for money.
>
> Both units also consume DTOs from the external app `app.green-go.ro`. Inferences are marked ⚠️.

## Entity & State Shapes

**Landing — D1 tables** (created lazily with `CREATE TABLE IF NOT EXISTS` inside `src/worker.js`)
- `waitlist`: `id` (autoincrement), `email` (NOT NULL UNIQUE), `phone`, `consent_at` (NOT NULL), `source`,
  `country`, `created_at`.
- `qr_links`: `slug` (PK), `name`, `destination`, `active` (0/1), `created_at`.
- `qr_scans`: an append-only event log (`id`, `slug`, `country`, `created_at`).

```mermaid
erDiagram
    qr_links ||--o{ qr_scans : "slug (⚠️ NO FK)"
    waitlist {
        int id PK
        text email UK
        text consent_at
    }
```

**Dashboard — Durable Object `GreenGoStore` keys** (JSON values)
- `snapshot`: `{end, partialDay, refreshed, syncedAt, days[], contacts[]}`. Each `days[]` row holds
  d/n/gross/refunds/fees/`s1..s4`/`hours`/`amounts`.
- `restaurantFacts` / `restaurantBook`: rows per day × `rid` (hashed Connect account) with gross, refunds, fees,
  `app`, `appBack`, transfers and net.
- `forecast`: `{version, schedules[{key,d,from,to}], goals[{month,orders,gross,net}], capacity, history,
  annual, monthly, revised2027}`.
- `state`: sync bookkeeping, including tasks, `failure`, `end`, `history` (last 20 runs), `revision`,
  `restaurantVersion`, `forecastVersion`, `reconciliation` and the `customerBook` flag.
- `recentEvents`: Stripe webhook event digests, used for de-duplication.
- Transient, in Worker memory only: the live payment feed (`orderFeed`, which includes client name and email),
  the customer report, and the delivery and courier caches.

**External DTOs** (consumed read-only, with shapes implied by the consumer code)
- Merchant (`/api/merchant/name`): id, name, image, `openingHours[{dayOfWeek,openTime,closeTime}]`,
  `isTempClosed`, `isComingSoon`.
- Promotion (`/api/promotions/active`): merchant, `discountPercent`, `scope`, `schedules[{dayOfWeek}]`.
- Delivery (`POST /api/deliveries/search`): `orderId`, `status`, restaurant, courier, pickup time, amount (cents).
- Courier roster (`GET /api/admin/couriers`, Admin JWT): `{asOf, couriers[{id,name|null,available}]}`. The Worker forwards only `{name,available}` with the name shortened. The public fallback is only a count.

## Key Constraints & Invariants

**D1 (landing)**
- `waitlist.email` is `UNIQUE`. It is lowercased before insert; duplicates return `duplicate:true` rather than an error.
- `waitlist.consent_at` is NOT NULL. It is the legal proof of consent: never insert a row without it.
- `waitlist.phone` is nullable (exported as an empty CSV cell). `source`/`country` fall back to an empty string.
- `qr_links.slug` is the PK and must match `QR_SLUG_RE` (lowercase alphanumerics and hyphens, ≤40 chars). The
  slug is immutable, so the code has no rename path.
- `qr_links.name` and `destination` are NOT NULL. `destination` must be an http(s) URL of ≤2000 chars (`qrCleanDestination`).
- ⚠️ NO FK from `qr_scans.slug` to `qr_links.slug`. There are no cascades and no migrations.

**Durable Object (dashboard)**
- Money is always an integer number of **bani** (RON minor units). Only `ron` charges are accepted.
- `snapshot` invariants are enforced by `validate` in `dashboard/report.mjs`: `s1+s2+s3+s4 = n`;
  refunds ≤ gross; missing fees ⇒ `fees=0`; contiguous days.
- The no-regression guard (`readyToPublish`) rejects a snapshot or restaurant book that is older or smaller.
- `forecast` writes are limited to ≤64 KB, capacity 0.1–20, ≤800 `schedules` and ≤120 `goals`. `version` must
  match the stored value, otherwise the save returns 409.
- Publishing and forecast writes run inside `storage.transaction`. Stripe reads happen outside the transaction;
  `revision` and the no-regression guard keep the result consistent.

**Nullables the UI must handle**
- Restaurant rows: `unverified` = charges without `metadata.order_id`, counted in the sums but not in `orders`.
  When fees, `app` or `appBack` are unknown, `net` is null and `missing` is >0; the UI shows „—” and never
  estimates. `greenfield.mjs` refuses to project with nulls.
- A delivery's `deadline` is null once the status is `PICKED_UP`.
- Forecast `net` can be null.

## Notable data patterns

- **Lazy DDL on the request path**: the D1 schema is created by `ensureTable`/`ensureQrTables` on first use.
  To change the schema, edit those statements. ⚠️ No migration tooling exists, so existing tables are not altered.
- **Audit trail**: there are no audit tables.
  - Implicit trails: `waitlist.consent_at`/`created_at`, the append-only `qr_scans` log, `state.history`
    (last 20 sync runs), and the frozen forecast `history`/`monthly`/`annual` used to review accuracy later.
- **Volume**:
  - `qr_scans` grows with every scan and is indexed by `qr_scans_slug_time (slug, created_at)`.
  - `waitlist` is small. Subscriber search runs `instr(lower(...))` over email, phone and source with no index,
    so every search is a full table scan.
  - A Stripe read is paged and capped at 40×100 charges per run.
  - Durable Object values are bounded: `recentEvents` ≤512 entries over 4 days, history ≤20 runs, forecast
    history ≤90 days.
- **Dead or misleading fields**:
  - `qr_scans.country` is written but never read by the stats queries.
  - `waitlist.id` is used only for ordering.
  - QR daily stats use a fixed `+2 hours` offset, which is wrong in summer.
- **Privacy by shape**:
  - Customer, charge and account ids are SHA-256 hashed.
  - Client names and emails exist only in Worker memory and are never persisted.
  - `sql/clienti.sql` returns counts only.
- **Client storage**:
  - localStorage `greengo_consent_v1` holds `{ts, analytics, marketing}` (180-day lifetime).
  - localStorage `greengo_launch_signed` marks a completed waitlist signup.
  - sessionStorage `greengo_utm` keeps UTM parameters for the waitlist `source` field.
  - sessionStorage `gg-refresh-state` (dashboard `refresh.js`) holds the view state (period, filters, scroll)
    and is cleared once it has been restored after a reload.
- **Caching**: landing HTML/JS is served with `cache-control: no-store`. The dashboard caches backend reads in
  memory: deliveries 55 s, couriers 55 s (30 s on failure), Access JWKS 5 min; the browser polls both every 60 s. A failed delivery read
  returns 503, never an empty list.
- **PC copy**: `/api/snapshot` is exported as JSON (`data/Green-Go-PC.json`) and rebuilt into an offline
  `index.html` by `dashboard/build.mjs`/`mirror.mjs`. The shape must stay compatible with `report.mjs` `validate`.
