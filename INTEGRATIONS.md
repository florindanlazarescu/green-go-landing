# Integrations

Technical layer for the two Cloudflare Workers in this repo. The landing Worker is `production-worker` (`src/worker.js`, root `wrangler.toml`). The private dashboard Worker is `greengo-dashboard` (`dashboard/cloud/*.mjs`, `dashboard/cloud/wrangler.example.toml`). The repo has no OpenAPI, AsyncAPI or Protobuf specs. Contracts are defined in code, plus Romanian markdown in `dashboard/cloud/comenzi-live.md`, `dashboard/cloud/curieri-backend.md` and `dashboard/cloud/README.md`. In this file, `greengo-backend` means the GreenGO delivery app backend at `https://app.green-go.ro` (staging: `https://delivery-staging.green-go.ro`). Its code is not in this repo, and its canonical repo id is unknown ⚠️.

## External Dependencies

| Name | Direction | Purpose | Contract type | Fragility |
|------|----------|---------|--------------|-----------|
| greengo-backend (`app.green-go.ro`) | Outbound | Signup or contact notification mail, promotions, merchant list (landing). Active orders and couriers (dashboard). | REST (informal) | High |
| Stripe REST v1 (`/v1/charges`) | Outbound | Authoritative live payments snapshot (dashboard direct/live mode) | REST, pinned `Stripe-Version 2026-12-16.endive` | Med |
| Stripe Data Queries v2 (`/v2/data/query_runs`) | Outbound | SQL history, 12:00 reconciliation audit, Connect restaurant book | REST async query, preview `2026-10-28.preview` | High (preview API) |
| Stripe webhooks (card edge `green-go-landing.POST /stripe`, served by `greengo-dashboard`) | Inbound | Trigger a live re-sync on charge, refund and dispute events | Webhook (HMAC-SHA256) | Med |
| Resend (`api.resend.com/emails`) | Outbound | Optional welcome email to a new waitlist subscriber | REST/SaaS | Low (best effort) |
| `cloudflare-d1` — Cloudflare D1 `DB` (`greengo-launch-waitlist`) | Outbound | Stores the waitlist, `qr_links` and `qr_scans` tables, created at runtime | Binding | Med |
| Cloudflare Access (JWT + JWKS `https://<ACCESS_TEAM_DOMAIN>/cdn-cgi/access/certs`) | Inbound gate + Outbound JWKS fetch | Authenticates dashboard admins (`PARTNER_EMAILS`) | REST + JWT RS256 | Med (fail-closed) |
| `cloudflare-durable-objects` — Durable Object `GreenGoStore` (`REPORTS`, singleton `greengo-live`) | Internal binding | Dashboard state, snapshots, history, forecast, webhook dedup, alarms | Binding (SQLite DO) | Low |
| `codex-stripe-connector` — Codex app-server MCP + Stripe connector (local PC mode only) | Outbound | Manual Stripe sync from the Windows PC (`dashboard/sync.mjs`, `codex-stripe.mjs`) | JSON-RPC over stdio | High ⚠️ (depends on a desktop app) |
| App stores (Apple `id6813883861`, Google Play `green.go.staging` ⚠️) | Outbound links | App download links on the marketing pages | Static URL | Low (Play link uses the staging package id) |
| Meta Pixel / GA4 (`lansare/`) | Outbound | Lead conversion tracking, gated by consent | Browser script | Low (IDs are empty, so it is currently disabled) |
| WhatsApp community invite (`chat.whatsapp.com/<invite>`, hardcoded in `src/worker.js:58` and `lansare/lansare.js:5`) | Outbound link | Community join link, used in every welcome email and on the launch page | Static URL (informal) | Med (a rotated or revoked invite breaks emails already sent) |
| Social profiles (`facebook.com`, `instagram.com`, `tiktok.com` `/greengoromania`; `index.html:43,364-366`) | Outbound links | Brand presence; schema.org `sameAs` | Static URL | Low |
| Orphan page `3_d_carousel_gallery_html.html` → `cdn.jsdelivr.net` (Pico CSS), `images.unsplash.com` | Outbound (browser) | None. Dead demo page, but still served publicly because it is not in `.assetsignore` | CDN assets | Low |
| GitHub Actions → Cloudflare (`.github/workflows/deploy.yml`) | Outbound (CI/CD) | Push to `main` runs `npx wrangler deploy` and push to `staging` runs `--env staging`. Landing Worker only. No test gate. | Wrangler CLI + `CLOUDFLARE_API_TOKEN` secret | Med (unpinned `npx wrangler`) |
| GitHub Actions → Cloudflare (`.github/workflows/deploy-dashboard.yml`) | Outbound (CI/CD) | Push to `main` touching `dashboard/**` (or manual run) deploys `greengo-dashboard` after the non-browser tests. The config is generated from `wrangler.example.toml` without `[vars]` or `[[routes]]`, so variables, secrets and custom domains stay as configured in Cloudflare (`keep_vars = true`). | Wrangler from `package-lock.json` + `CLOUDFLARE_API_TOKEN` secret | Low–Med (only code, bindings, crons and migrations are replaced) |

## Exposed APIs

**Landing Worker `production-worker`.** Router: `src/worker.js:486-540`. Error envelope: `{ok:false,error:"<code>"}`. The admin endpoints use the shared `EXPORT_KEY` sent as `Authorization: Bearer`. The legacy `?key=` query parameter is deprecated but still accepted.

| Endpoint (method + path) | Business scope it serves | Contract exposed (shape / spec) |
|--------------------------|--------------------------|----------------------------------|
| `POST /api/waitlist` | Pre-launch signup so users are notified when the app launches | Requires same-origin `Origin`. Request: `{email, phone?, consent:true, source?, website(honeypot)}`. Response: `{ok, emailed, duplicate}`. Errors: 403 `origin`; 400 `bad_request`, `email`, `phone`, `consent`; 503 `unavailable`, `storage`; 502 `notification`. Other methods return 405. |
| `GET /api/waitlist/subscribers?page&q` | Admin browsing and search of the launch list | Bearer `EXPORT_KEY`. Response: `{ok, items:[{email,phone,created_at,consent_at,source,country}], total, page, pageSize:50}` |
| `GET /api/waitlist/export?q` | Admin CSV export of the launch list for the campaign | Bearer `EXPORT_KEY` (or `?key=`, deprecated). Returns `text/csv` with a BOM. Columns: `email,telefon,data_inscrierii,data_acord,sursa,tara`. Cells are escaped against formula injection. |
| `GET /api/qr/links` | Lists printed-QR short links with scan stats | Bearer. Response: `{ok, results:[{slug,name,destination,active,created_at,total,day1,week,last_scan}]}` |
| `POST /api/qr/links` | Creates a QR short link | Bearer. Request: `{name, slug, destination?, active?}`. Response: 201 `{ok,slug}`, or 409 `exists`. |
| `PATCH /api/qr/links/<slug>` | Retargets or disables a QR code without reprinting it | Bearer. Request: `{name?,destination?,active?}`. Response: `{ok}`, or 404. |
| `GET /api/qr/links/<slug>/daily` | Daily scan chart for the last 30 days (RO time) | Bearer. Response: `{ok, results:[{day,scans}]}` |
| `GET/HEAD /qr/<slug>` | Public QR scan redirect that also counts scans | 302 to the destination. For green-go.ro hosts it appends `utm_source=qr&utm_medium=<slug>&utm_campaign=lansare`. Bots are not counted. An unknown slug returns 404. |
| `GET /`, `/index.html` | Redirects to `/lansare/` until `LAUNCH_AT` | 302 that keeps the query string. `?preview` bypasses it. |
| `*` (static assets) | Marketing site (landing, launch page, merchants, legal pages, admin pages) | In HTML and JS, `https://app.green-go.ro` is rewritten to `APP_BASE_URL`, with `cache-control: no-store`. Requires `run_worker_first=true`. `[assets] directory="."` publishes the whole repo root except `.assetsignore`, which does **not** exclude `_mapping/`, `.github/`, the root context `*.md` files or the carousel page. They become public on the next deploy. |

**Dashboard Worker `greengo-dashboard`.** Router: `dashboard/cloud/worker.mjs:66-147`. Every route except `/stripe` requires a Cloudflare Access JWT whose email is listed in `PARTNER_EMAILS` (admin role).

- **Header and same-origin checks.** The `X-Green-Go: 1` header plus `Origin`/`Sec-Fetch-Site` same-origin checks apply **only** to `GET /api/orders`, `/api/customers`, `/api/deliveries` and `/api/couriers`, and to the admin-only `POST /api/refresh` and `/api/forecast`. On the two POSTs, `Origin` is mandatory.
- **Exceptions.** `GET /api/status` needs Access only. `GET /api/snapshot` needs Access plus the admin role. It has no CSRF header check, so the download relies on Access cookies alone (`dashboard/cloud/worker.mjs:87-140`).
- **Query strings** are rejected everywhere except `/api/customers`.

| Endpoint (method + path) | Business scope it serves | Contract exposed (shape / spec) |
|--------------------------|--------------------------|----------------------------------|
| `POST {EVENTS_ORIGIN}/stripe` (dashboard Worker `greengo-dashboard`; card edge `green-go-landing.POST /stripe`) | Receives Stripe payment-change events to trigger a live re-sync | Verified by `Stripe-Signature`. Responses: 204; 400 for a bad signature; 503 when not in live mode. Only the SHA-256 digest of the event id is stored. |
| `GET /` | Private owner/partner business dashboard (Romanian) | Server-rendered HTML with a CSP nonce |
| `GET /api/status` | Shows sync health to the user | `{mode,running,failure,end,syncedAt,…}`. Admins also get `history` and `reconciliation`. Every listed user is an admin, so the `FAILED` masking for partners is no longer reached. |
| `GET /api/orders` | Live Stripe payments view ("Plăți Stripe") | Rows from `OrdersCollector`; 503 when not in live mode |
| `GET /api/customers?from&to` | Customer recurrence report | Exactly two ISO dates, with from ≤ to. Response: `{syncedAt,refreshed,restaurantVersion,report,pending}` |
| `GET /api/deliveries` | "Comenzi LIVE → În lucru": active orders | `{configured:false}` when no token is set; otherwise rows plus `interval` |
| `GET /api/couriers` | Courier roster with declared availability, or the available-courier count | `{asOf,couriers:[{name,available}]}` when the Admin roster is readable; otherwise `{asOf,available,rosterUnavailable?}` (`rosterUnavailable` only when Admin credentials are configured). Names are shortened to first name + last initial or replaced by `Curier #id`; no ids or other backend fields reach the browser. |
| `GET /api/snapshot` | Admin JSON export for the local PC mirror | Admin only; JSON attachment consumed by `dashboard/mirror.mjs` |
| `POST /api/refresh` | Admin manual Stripe re-sync | Admin only, empty body. 202, or 429 `{failure:'WAIT'}` (limited to 1 per minute) |
| `POST /api/forecast` | Saves the admin's revenue-forecast inputs | Admin only. JSON body validated by `forecastInput` (`forecast.mjs:41-63`) |
| `scheduled()` (cron `0 9-20 * * *` UTC) | Hourly Stripe sync, plus the 12:00 audit and menu job (Bucharest 12–22) | Internal; no HTTP contract |

The local PC mode also exposes a loopback service at `127.0.0.1:47831` with `POST /refresh`, `/status` and `/stop` (`dashboard/server.mjs`). It requires an exact `Host`, `Origin: null` and the per-PC `X-Green-Go` id. It is not exposed beyond the PC.

## Consumed APIs

Edge names must match the `consumes` list in the `ARCHITECTURE.md` repo card. REST edges use `<owner>.<METHOD> <path>`; SaaS edges use the bare provider id. Landing-side calls to `greengo-backend` go to `APP_BASE_URL`: the Worker reads it directly, and static files get it through rewriting, so staging resolves to `delivery-staging.green-go.ro`. Dashboard calls are hardcoded to production `https://app.green-go.ro`.

| API / endpoint (or base URL) | Business scope (why we call it) | Contract / DTO (shape or spec) | Owner (repo/system) |
|------------------------------|----------------------------------|--------------------------------|---------------------|
| `greengo-backend.GET /api/email` (`src/worker.js:116-136`; browser `main.js:245`) | Emails info@green-go.ro about each launch signup (Worker) and each partner contact form (browser) | Query params: `subject, company, email, phone, city, message` (PII in the URL ⚠️). Only 2xx counts as success. The browser call uses `no-cors`, so its result is opaque. | greengo-backend ⚠️ (repo id unknown) |
| `greengo-backend.GET /api/promotions/active` (`main.js:143`) | Shows active merchant promotions on the landing page | Array of `{merchantId, merchantName, discountPercent, targets[], scope: ALL\|CATEGORY\|ITEM, name, targetNames?, schedules?[{dayOfWeek(0=Mon)}]}` | greengo-backend ⚠️ |
| `greengo-backend.GET /api/merchant/name` (`merchants.js:120`) | Lists partner restaurants with their open/closed/coming-soon status | `{merchants:[{id, name, isTempClosed, isComingSoon, openingHours[{dayOfWeek,openTime,closeTime}], image?}]}`. Cards link to `/merchant/menu?id=`. | greengo-backend ⚠️ |
| `greengo-backend.POST /api/deliveries/search` (`dashboard/cloud/deliveries.mjs`) | Active orders for "Comenzi LIVE → În lucru" | Bearer JWT from the admin login below. The response must be 200 JSON with no `content-range` or pagination, and every `orderId` must be a unique positive number. The status→column map, cents RON and no-PII rule are in `dashboard/cloud/comenzi-live.md:5-40`. | greengo-backend ⚠️ |
| `greengo-backend.POST /api/users/login` (`dashboard/cloud/backend-auth.mjs`) | Admin session for the dashboard backend calls | JSON `{email, password}` from the secrets `GREENGO_ADMIN_EMAIL`/`GREENGO_ADMIN_PASSWORD`; accepts only 200 JSON with `action: "authenticated"` and a JWT. The token is cached in memory per Durable Object, refreshed 5 min before the earliest of `userToken.expires` and the JWT `exp`, re-requested once on a stale-token 401, with a 60 s back-off after any failure. | greengo-backend ⚠️ |
| `greengo-backend.GET /api/admin/couriers` (`dashboard/cloud/couriers.mjs`) | Named courier roster for the Comenzi LIVE panel | Bearer JWT from the admin login above, from the same per-Durable-Object session as deliveries. Accepts only 200 JSON `{asOf, couriers:[{id, name\|null, available}]}` with a complete list (no `cursor`, `complete!==false`), unique positive ids and `asOf` between 5 s in the future and 45 s old. Any other outcome falls back to the public count. | greengo-backend ⚠️ |
| `greengo-backend.GET /api/users/available-couriers` (`dashboard/cloud/couriers.mjs`) | Number of available couriers (fallback, and the only source without Admin credentials) | Public call without auth, returning an integer | greengo-backend ⚠️ |
| `stripe` — `GET /v1/charges` (`dashboard/cloud/direct.mjs`) | Authoritative live payments snapshot | Bearer `STRIPE_DIRECT_KEY` (`rk_live_*` enforced), `Stripe-Version 2026-12-16.endive`. Fetches 100 per page, up to 40 pages. Charge fields are mapped in `direct.mjs` (→ DATA_MODEL.md). | Stripe |
| `stripe` — `POST/GET /v2/data/query_runs` (`dashboard/cloud/stripe.mjs`) | SQL history, contacts, 12:00 reconciliation audit, Connect restaurant book | Bearer `STRIPE_READ_KEY` (`rk_live_*`), `Stripe-Version 2026-10-28.preview`. Creates the run, then polls it, reading up to 19 result pages. | Stripe |
| `codex-stripe-connector` (local PC mode only; `dashboard/sync.mjs`, `codex-stripe.mjs`) | Manual Stripe sync from the owner's Windows PC | JSON-RPC over stdio to Codex app-server MCP; only the `execute_query_run` and `retrieve_query_run` tools | Codex app-server + Stripe connector ⚠️ |
| `resend` — `POST https://api.resend.com/emails` (`src/worker.js:98-114`) | Optional welcome email to a new subscriber | Bearer `RESEND_API_KEY`, plus `MAIL_FROM` and `MAIL_REPLY_TO`. Standard Resend email JSON. | Resend |
| `cloudflare-access` — `GET https://<ACCESS_TEAM_DOMAIN>/cdn-cgi/access/certs` (`dashboard/cloud/access.mjs`) | JWKS used to verify `Cf-Access-Jwt-Assertion` | JWK set; RSA keys must be ≥2048 bits | Cloudflare Access |
| Same-origin calls from the browser UIs (`lansare/lansare.js`, `administrare/inscrieri/`, `qr-admin/`, `dashboard/src/*-view.js`) | The UIs call their own Worker APIs | See Exposed APIs. These are internal edges, not cross-repo. Dashboard deliveries are polled every `interval`, which is 120 s by default or 15 s when `GREENGO_DELIVERIES_INTERVAL=15`. This drives the load on `greengo-backend`. Browser fetch timeouts: couriers 12 s, deliveries 15 s, orders and customers 30 s, forecast POST 12 s. Each tab also checks for updates every 90 s. | this repo |

Notes on edges that are not in this table:

- **Stripe webhooks** are inbound only. Their edge is the card's `exposes` entry `green-go-landing.POST /stripe`, served by the dashboard Worker at `EVENTS_ORIGIN`. They are not a consumed edge.
- **Bindings** `cloudflare-d1` and `cloudflare-durable-objects` are platform bindings (see External Dependencies).

## Contract Details

### greengo-backend (`app.green-go.ro`)

- **Endpoint / queue / topic:**
  - Landing: `/api/email`, `/api/promotions/active`, `/api/merchant/name`.
  - Dashboard: `/api/users/login`, `/api/deliveries/search`, `/api/users/available-couriers`, `/api/admin/couriers`.
- **Auth:**
  - Landing calls send no auth.
  - Dashboard delivery calls use a Bearer JWT obtained by logging in with the dedicated Admin service account (`GREENGO_ADMIN_EMAIL`, `GREENGO_ADMIN_PASSWORD`). The courier roster (`/api/admin/couriers`) uses the same Admin JWT; the public available-courier count is called without auth.
  - Never call `POST /api/users/check-in`. It is forbidden by `curieri-backend.md:36`.
- **Contract documented?** Informally. The code is the contract, plus the Romanian docs `comenzi-live.md` and `curieri-backend.md`, and the backend's own `INTEGRATIONS.md` for `/api/admin/couriers`.
- **What breaks if it changes:**
  - Signups return 502 `notification` and the team loses signup and contact emails.
  - The promotions and merchant sections on the landing page show errors.
  - The dashboard's Comenzi LIVE and courier panels return 503. They fail closed, never showing an empty list.
- **Resilience (retry / timeout / circuit breaker):**
  - Timeouts: 15 s for the landing notify, 10 s for merchants (with a retry button), 8 s for deliveries, 4.5 s for couriers.
  - Dashboard calls use `redirect:'manual'`.
  - Polling and caching: the browser polls deliveries and couriers every 60 s. The Worker shares one in-memory read for 55 s (couriers: 30 s after a failure), so the backend sees at most about one call per endpoint per minute.
  - There is no retry or circuit breaker. Promotions have no timeout.
- **Deprecated?** No. However, the dashboard hardcodes the production host, so there is no staging path for it ⚠️.

### Stripe (REST v1, Data Queries v2, webhooks)

- **Endpoint / queue / topic:**
  - `GET /v1/charges` (direct and live mode).
  - `/v2/data/query_runs` (SQL mode, audit, restaurant book).
  - Inbound `POST {EVENTS_ORIGIN}/stripe`, covering 11 charge, refund and dispute event types (`webhook.mjs:3-8`).
- **Auth:**
  - Restricted keys `STRIPE_DIRECT_KEY` and `STRIPE_READ_KEY`; the code enforces the `rk_live_*` format.
  - Webhooks are signed with `STRIPE_WEBHOOK_SECRET`. Verification uses HMAC-SHA256 with a 300 s tolerance, a 256 KB body limit, and accepts multiple `v1` signatures (for secret rotation).
- **Contract documented?** Yes for Stripe's public APIs. The pinned versions are a preview (`2026-10-28.preview`) and `2026-12-16.endive`.
- **What breaks if it changes:**
  - Sync failures surface in the UI as `STRIPE_ACCESS`, `RETRY`→`FAILED`, `INCOMPLETE`, `TIMEOUT` or `QUERY_FAILED`.
  - Reconciliation and the restaurant book go stale.
  - `readyToPublish` refuses to publish a snapshot that would regress history.
- **Resilience (retry / timeout / circuit breaker):**
  - Direct mode: 15 s timeout per page. 401/403 maps to `ACCESS`; 429, 5xx and transport errors map to `RETRY`. More than 40 pages gives `INCOMPLETE`. Jobs ending in `RETRY`, `INCOMPLETE` or `STALE` are retried up to 3 times after 5/15/60 s (`live.mjs:175`).
  - Queries: 15 s timeout per request (`stripe.mjs:32`). Polls every 4 s, then backs off from 5 s to 20 s. Jobs are capped at 12 minutes. `RETRY` is retried up to 3 times with a 15/30/45 s linear backoff (`jobs.mjs:116-118`). An `INCOMPLETE` result is re-queried once after `retryDelay`=30 s, within the deadline. An ambiguous POST is never replayed.
  - Menu/restaurant-book job: on `RETRY` it is retried after 15 s, up to 3 times (`live.mjs:230-235`). Polling goes 4 s, then 5–20 s.
  - Webhooks: the last 512 digests are deduplicated for 4 days, with a 1.5 s debounce. The payload is never trusted; amounts are always re-read from Stripe.
- **Deprecated?** Partly. The legacy SQL-only `Jobs` runner is kept as a fallback for when `STRIPE_DIRECT_KEY` is absent (`live.mjs:13-16`).

### Cloudflare Access

- **Endpoint / queue / topic:** The `Cf-Access-Jwt-Assertion` header, verified against the JWKS at `https://<ACCESS_TEAM_DOMAIN>/cdn-cgi/access/certs`.
- **Auth:**
  - RS256 JWT. The Worker checks `iss`, `aud` (`ACCESS_AUD`), `type=app`, `exp`, `nbf` and `iat`. The request host is not checked; Access in front of the Worker and the `aud` check do that job.
  - Role: every address in `PARTNER_EMAILS` → admin; anything else is denied.
- **Contract documented?** Yes (Cloudflare docs). The setup is in `dashboard/cloud/README.md`.
- **What breaks if it changes:** Every dashboard request is denied, because the design fails closed.
- **Resilience (retry / timeout / circuit breaker):** JWKS fetch has a 5 s timeout. Keys are cached for 5 minutes, and an unknown `kid` triggers a refetch after 15 s. Any failure denies the request.
- **Deprecated?** No.

### Cloudflare D1 (`greengo-launch-waitlist`) and Durable Object `GreenGoStore`

- **Endpoint / queue / topic:**
  - D1 binding `DB` holds the waitlist, `qr_links` and `qr_scans` tables, created at runtime by `ensureTable` and `ensureQrTables`. There are no migrations.
  - DO binding `REPORTS` is a single `greengo-live` instance.
- **Auth:** Platform bindings.
- **Contract documented?** Informally. The schema exists only in code (`src/worker.js:41-55,322+`), and the DO has a single SQLite migration, `v1`.
- **What breaks if it changes:**
  - Landing: signups or admin calls return 503 `storage`/`unavailable` or 500 `db`. QR scan counting is best effort.
  - The dashboard loses its state and history.
- **Resilience (retry / timeout / circuit breaker):** None. Signup uses `INSERT OR IGNORE`, so a retry is idempotent and returns `duplicate:true`.
- **Deprecated?** No. The staging D1 has no `database_id`, so wrangler resolves it by name ⚠️.

### Resend

- **Endpoint / queue / topic:** `POST https://api.resend.com/emails`.
- **Auth:** Bearer `RESEND_API_KEY`. This is optional; no welcome email is sent when it is unset.
- **Contract documented?** Yes (Resend public API).
- **What breaks if it changes:** The welcome email silently stops; signup itself is unaffected.
- **Resilience (retry / timeout / circuit breaker):** None (no timeout, no retry). Fire-and-forget via `ctx.waitUntil` with `.catch(() => false)`.
- **Deprecated?** No.

### `codex-stripe-connector` — Codex app-server MCP / Stripe connector (local PC mode)

- **Endpoint / queue / topic:** JSON-RPC over stdio, limited to the `execute_query_run` and `retrieve_query_run` tools (`dashboard/sync.mjs:27-45`, `codex-stripe.mjs`).
- **Auth:** The user's own Codex Stripe connector. The account must be livemode `GREEN GO DELIVERY S.R.L.`.
- **Contract documented?** Informally (`dashboard/README.md:47-57`).
- **What breaks if it changes:** Manual sync on the PC stops working. Mirroring from the cloud `/api/snapshot` export still works.
- **Resilience (retry / timeout / circuit breaker):** RPC timeout of 75 s, backoff of 2–5 s, and a file lock at `data/sync.lock`.
- **Deprecated?** No. It depends on the OpenAI Codex Windows desktop app ⚠️.

## Informal Contracts

| Integration | What it relies on | Where recorded | What breaks if it changes |
|-------------|-------------------|----------------|---------------------------|
| greengo-backend `GET /api/email` | A GET mailer that takes PII in the query string. Shared by the landing Worker (signup notify) and the browser contact form (`no-cors`, so success is always assumed ⚠️). | Unknown (code only) | Team notifications stop. The Worker returns 502 for each signup, while the browser shows false success. |
| greengo-backend promotions and merchant list | Field names and enums (`scope`, `dayOfWeek` 0=Mon, `isTempClosed`, `isComingSoon`, `openingHours`) | Unknown (code only: `main.js`, `merchants.js`) | The promotions and merchant sections on the landing page render incorrectly or show errors. |
| greengo-backend `POST /api/deliveries/search` | An unpaginated full list, unique `orderId`, status→column mapping, ISO or legacy Bucharest wall-clock times, cents RON, no customer PII | `dashboard/cloud/comenzi-live.md` (RO) | Comenzi LIVE returns 503 (it fails closed). |
| greengo-backend courier roster (`/api/admin/couriers`) | `{asOf, couriers:[{id, name, available}]}`, complete and with `asOf` less than 90 s old; Admin role | `dashboard/cloud/curieri-backend.md` and the backend `INTEGRATIONS.md` | Falls back to the public available-courier count with `rosterUnavailable`. |
| `APP_BASE_URL` string rewriting | Static HTML and JS contain the literal `https://app.green-go.ro`, which the Worker rewrites | `src/worker.js:515-535` comments | Staging pages call the production backend if a URL is written in any other form. |
| Cloud `/api/snapshot` → local `dashboard/mirror.mjs` | The JSON snapshot shape is shared between the hosted and PC dashboards | Code only (`dashboard/mirror.mjs`, `cloud/pc.js`) | The PC mirror import fails or shows stale data. |
| WhatsApp community invite link | One hardcoded invite URL in the welcome email (`src/worker.js:58`) and on the launch page (`lansare/lansare.js:5`) | Code only | If the invite is rotated or revoked, emails already sent and all pages carry a dead link. Emails cannot be fixed after sending. |
| Admin pages ↔ `EXPORT_KEY` | One shared static key for the waitlist and QR admin. The deprecated `?key=` query form is still accepted. | `src/worker.js:204-220,311` comments | Admin access is lost, or the key leaks through URLs. |

## Resilience Gaps

| Integration | Missing pattern | Consequence of failure |
|-------------|----------------|------------------------|
| greengo-backend `/api/email` (landing notify) | Retry; transactional ordering (no outbox) | The D1 row is committed before the notify call. On failure the user gets 502 and a retry returns `duplicate:true`, so the team is never notified ⚠️. |
| greengo-backend `/api/email` (browser contact form) | Response check (`no-cors`), retry | Partner leads can be lost while the user sees success. |
| greengo-backend `/api/promotions/active` | Timeout, retry | The fetch can hang, leaving the promotions section stuck on load. |
| Resend welcome email | Timeout, retry, logging | The welcome email is silently not sent. |
| greengo-backend deliveries and couriers (dashboard) | Retry, circuit breaker, staging endpoint | Transient errors show a 503 or a fallback count; the panels recover on the next poll. |
| Stripe webhook ingress | DLQ, alerting (observability disabled) | Missed events are only visible in the Stripe Workbench. The hourly cron sync limits the staleness. |
| D1 (landing) | Retry, migrations, alerting | Signups and admin calls fail with 503 or 500. Schema drift must be handled by hand. |
| GitHub Actions deploy | Test gate, pinned wrangler, asset allow-list | Untested code reaches production on push to `main`. `.assetsignore` gaps publish `_mapping/`, `.github/` and the context docs on `green-go.ro`. |
| All outbound calls | Shared retry/circuit-breaker library, structured logging, monitoring | Failures surface only as UI failure codes or through `wrangler tail`. |
