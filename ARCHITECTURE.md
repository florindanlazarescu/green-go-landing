# Architecture

## Repo card

```yaml
repo: green-go-landing
type: fullstack
purpose: Public marketing/launch site for GreenGO local food delivery (Greenfield, Bucharest) plus a private owner/partner business dashboard over Stripe revenue and live operations.
owns: [marketing-site, launch-waitlist, merchant-showcase, promotions-display, partner-contact, qr-campaign-links, cookie-consent, revenue-reporting, customer-recurrence, restaurant-earnings, revenue-forecasting, live-orders-monitoring, courier-presence-monitoring]
consumes:
  - {name: "greengo-backend.GET /api/email", type: microservice, via: REST}
  - {name: "greengo-backend.GET /api/merchant/name", type: microservice, via: REST}
  - {name: "greengo-backend.GET /api/promotions/active", type: microservice, via: REST}
  - {name: "greengo-backend.POST /api/users/login", type: microservice, via: REST}  # dashboard Admin service-account session
  - {name: "greengo-backend.POST /api/deliveries/search", type: microservice, via: REST}
  - {name: "greengo-backend.GET /api/admin/couriers", type: microservice, via: REST}  # Admin JWT; named courier roster
  - {name: "greengo-backend.GET /api/users/available-couriers", type: microservice, via: REST}  # public count, fallback
  - {name: stripe, type: saas, via: REST}
  - {name: codex-stripe-connector, type: saas, via: JSON-RPC stdio}  # local PC mode only ⚠️
  - {name: resend, type: saas, via: REST}
  - {name: cloudflare-d1, type: infra, via: binding}
  - {name: cloudflare-durable-objects, type: infra, via: binding}
  - {name: cloudflare-access, type: infra, via: JWT/JWKS}  # JWKS fetched outbound
exposes:
  - {name: "green-go-landing.POST /api/waitlist", kind: rest}
  - {name: "green-go-landing.GET /api/waitlist/subscribers", kind: rest}
  - {name: "green-go-landing.GET /api/waitlist/export", kind: rest}
  - {name: "green-go-landing.GET /api/qr/links", kind: rest}
  - {name: "green-go-landing.POST /api/qr/links", kind: rest}
  - {name: "green-go-landing.PATCH /api/qr/links/<slug>", kind: rest}
  - {name: "green-go-landing.GET /api/qr/links/<slug>/daily", kind: rest}
  - {name: "green-go-landing.GET /qr/<slug>", kind: rest}
  - {name: "green-go-landing.POST /stripe", kind: webhook}  # inbound Stripe events (dashboard, EVENTS_ORIGIN); Access-gated dashboard / and /api/* are internal, excluded
  - {name: /, kind: route}
  - {name: /lansare/, kind: route}
  - {name: /administrare/inscrieri/, kind: route}
  - {name: /qr-admin/, kind: route}
```

## System Overview

GreenGO is a local food-delivery platform for the Greenfield neighbourhood in Bucharest. The ordering app and its
backend (`app.green-go.ro`, called `greengo-backend` here; canonical repo id unknown ⚠️) are **external** to this
repo. This repo holds two independent Cloudflare Workers with no framework and no bundler:
1. **Landing Worker `production-worker`** (repo root). It serves green-go.ro: the marketing page, live merchant
   list, today's promotions, the partner contact form, cookie consent, the pre-launch teaser `/lansare/` with
   waitlist signup (Cloudflare D1), QR short-links with scan counting, and two key-protected admin pages.
2. **Dashboard Worker `greengo-dashboard`** (`dashboard/`), private behind Cloudflare Access. Every address listed in
   `PARTNER_EMAILS` is an `admin` and can view Stripe revenue, customers, restaurant earnings, forecasts and „Comenzi LIVE”.
   A single Durable Object holds its state; the same UI can also run offline on the owner's Windows PC.

Landing down → public site, waitlist and QR redirects fail; dashboard down → only owner/partners lose reporting.

## System Context (C4 — Level 1)

```mermaid
flowchart LR
    visitor["Visitor / future customer"]
    marketer["GreenGO admin\n(EXPORT_KEY holder)"]
    owner["Owner (admin) / Partners"]
    stripeU["Stripe"]
    subgraph repo["green-go-landing"]
        landing["Landing Worker\nproduction-worker\n(green-go.ro)"]
        dash["Dashboard Worker\ngreengo-dashboard\n(private)"]
    end
    backend["greengo-backend\napp.green-go.ro\n(merchants, promos, email,\ndeliveries, couriers)"]
    resend["Resend\n(welcome email)"]
    access["Cloudflare Access\n(SSO / OTP, JWKS)"]
    codex["Codex App Server + Stripe connector\n(local PC mode only ⚠️)"]
    visitor -->|browse, sign up, scan QR| landing
    visitor -->|browser fetch merchants, promos, contact form| backend
    marketer -->|waitlist & QR admin| landing
    landing -->|signup notification /api/email| backend
    landing -->|welcome email| resend
    owner -->|login| access
    access -->|JWT-gated requests| dash
    dash -->|charges + Data Queries| stripeU
    stripeU -->|webhooks POST /stripe| dash
    dash -->|deliveries, courier roster| backend
    dash -->|JWKS| access
    owner -->|PC mode: manual sync via local tools| codex
    codex -->|Data Queries| stripeU
```

## External Integrations (at a glance)

| Integration | Business purpose (1 line) | Direction | Technical detail |
|-------------|---------------------------|-----------|------------------|
| greengo-backend (`app.green-go.ro`) | Supplies merchants, active promotions and the team-notification mailer to the landing site; supplies in-progress deliveries and the courier roster/count to Comenzi LIVE | Outbound | → INTEGRATIONS.md |
| Stripe (REST + Data Queries) | System of record for money: the dashboard rebuilds revenue, customer, restaurant and reconciliation reports from it | Outbound | → INTEGRATIONS.md |
| Stripe webhooks | Payment/refund/dispute events that trigger a near-real-time dashboard re-sync | Inbound | → INTEGRATIONS.md |
| Resend | Optional welcome e-mail to new waitlist subscribers | Outbound | → INTEGRATIONS.md |
| Cloudflare Access | Identity for the private dashboard (owner and partners); the dashboard maps the identity to a role | Inbound gate / Outbound JWKS | → INTEGRATIONS.md |
| Cloudflare D1 | Stores waitlist signups, QR links and QR scans | Outbound (binding) | → INTEGRATIONS.md |
| Cloudflare Durable Object `GreenGoStore` | Dashboard state: snapshot, sync history, forecast settings, restaurant book | Outbound (binding) | → INTEGRATIONS.md |
| Codex App Server + Stripe connector ⚠️ | Local/PC mode only: manual Stripe sync from the owner's Windows PC | Outbound | → INTEGRATIONS.md |

## Building Blocks (C4 — Level 2)

```mermaid
flowchart TB
    subgraph landingU["Landing unit (repo root, wrangler.toml)"]
        lw["Landing Worker\nsrc/worker.js\n(router, launch gate, APP_BASE_URL rewrite)"]
        static["Static site (ASSETS)\nindex.html, main.js, merchants.js, consent.js,\nlansare/, administrare/inscrieri/, qr-admin/, Legal/"]
        d1[("Cloudflare D1\ngreengo-launch-waitlist\nwaitlist, qr_links, qr_scans")]
    end
    subgraph dashU["Dashboard unit (dashboard/, cloud/wrangler.toml — gitignored)"]
        dw["Dashboard Worker\ncloud/worker.mjs\n(Access auth, API, SSR page, cron)"]
        do[("Durable Object GreenGoStore\n'greengo-live' (SQLite)\nstate, snapshot, forecast, books")]
        ui["Dashboard UI\nsrc/*.js concatenated by cloud/prepare.mjs\n→ cloud/generated/page.txt"]
        cron["Cron 0 9-20 * * * UTC\n(filtered 12–22 Bucharest)"]
    end
    subgraph localU["Local PC mode (dashboard/*.mjs)"]
        srv["server.mjs\n127.0.0.1:47831"]
        tools["build.mjs, mirror.mjs, sync.mjs,\nreport.mjs, launch.mjs, *.cmd"]
    end

    lw --> static & d1
    dw --> do & ui
    cron --> dw
    srv --> tools
    json[("data/Green-Go-PC.json\n(manual export from the dashboard)")]
    tools -->|readFileSync / stdin| json
```

- The Workers share no code, data, or credentials. The landing deploys via `.github/workflows/deploy.yml`
  (`main` → prod, `staging` → staging). The dashboard deploys via `.github/workflows/deploy-dashboard.yml` on pushes to
  `main` that touch `dashboard/**`: it runs `node cloud/prepare.mjs` and the non-browser tests, then deploys a config generated from the
  example without `[vars]`/`[[routes]]` (`dashboard/cloud/ci-config.mjs`). Variables, secrets and custom domains stay
  managed in Cloudflare (`keep_vars = true`).

## Layered View

```mermaid
flowchart TB
    pres["Presentation — static HTML/vanilla JS (landing pages, dashboard src/*-view.js), Worker routers (src/worker.js, cloud/worker.mjs)"]
    app["Application — sync runners Jobs / LiveJobs (cloud/jobs.mjs, live.mjs), forecast service, feeds (orders, deliveries, couriers)"]
    dom["Domain — report.mjs (validation, no-regression publish), src/forecast.mjs engine, metric rules (direct.mjs, sql/*.sql, restaurants.mjs)"]
    infra["Infrastructure — D1, Durable Object storage, Stripe clients (direct.mjs, stripe.mjs), backend clients, Access JWKS"]
    pres --> app --> dom
    app --> infra
```

- ⚠️ Landing route handlers query D1 directly (single file, no service/repository layer). Dashboard UI files are
  concatenated into one global scope; business math lives in views (`app.js`, `restaurants.js`, `business.js`).

## Module Map

| Module / package | Responsibility | Key dependencies | Flags |
|------------------|----------------|------------------|-------|
| `src/worker.js` | Landing router: launch gate, waitlist API, QR links/redirect, admin APIs, `APP_BASE_URL` rewrite | D1 `DB`, `ASSETS`, greengo-backend `/api/email`, Resend | ⚠️ HIGH COUPLING (single ~500-line file) |
| `index.html`, `main.js`, `merchants.js`, `consent.js` | Marketing page, promotions, merchant open/closed state, contact form, cookie consent | greengo-backend (browser fetch) | |
| `lansare/` | Pre-launch teaser and waitlist form (UTM capture, analytics events gated by consent) | `POST /api/waitlist` | |
| `administrare/inscrieri/`, `qr-admin/` | Key-protected admin UIs for the waitlist and the QR links | landing admin APIs | |
| `dashboard/cloud/worker.mjs` | Dashboard router, security headers, cron entry, DO `GreenGoStore` | access, jobs, live, forecast, render, feeds, webhook | |
| `dashboard/cloud/access.mjs` | Cloudflare Access JWT verification and `PARTNER_EMAILS` → admin mapping | Access JWKS | |
| `dashboard/cloud/jobs.mjs`, `live.mjs` | Stripe sync runners: SQL-only `Jobs` (fallback), `LiveJobs` (direct, audit and menu tasks, webhook-driven) | direct, stripe, report, reconcile, restaurants, customers, orders | |
| `dashboard/cloud/direct.mjs`, `stripe.mjs`, `webhook.mjs` | Stripe REST charges, Data Queries runs, webhook signature checking | Stripe | |
| `dashboard/cloud/deliveries.mjs`, `couriers.mjs`, `backend-auth.mjs` | Comenzi LIVE feeds from greengo-backend; `backend-auth` logs in as the Admin service account and caches the JWT per Durable Object | greengo-backend (hard-coded prod URL) | |
| `dashboard/cloud/prepare.mjs` | Required pre-deploy build: concatenates `src/*.js` into `cloud/generated/page.txt` | `dashboard/src/*` | Run manually before deploy |
| `dashboard/cloud/{orders,customers,restaurants,reconcile,render}.mjs` | Reporting: today's orders, customer recurrence, restaurant earnings/book, 12:00 reconciliation audit, SSR page | Stripe data, `report.mjs`, `page.txt` | |
| `dashboard/cloud/forecast.mjs` | Forecast settings, goals and frozen predictions | `src/forecast.mjs`, `src/greenfield.mjs` | |
| `dashboard/report.mjs` | Snapshot validation, report window, `readyToPublish` no-regression guard | — | ⚠️ SHARED KERNEL |
| `dashboard/src/forecast.mjs` | Forecast engine shared by the browser and the Worker | — | ⚠️ SHARED KERNEL |
| `dashboard/src/*.js` (`model.js`, `app.js`, `*-view.js`) | Dashboard UI; `model.js` holds helpers used by every view | global `SNAPSHOT` | ⚠️ SHARED KERNEL (`model.js`) |
| `dashboard/sql/*.sql` | Stripe SQL for payments, customers and the restaurant book | Stripe Data Queries | |
| `dashboard/*.mjs` (server, build, mirror, sync, launch) | Offline PC mode with a loopback service | Codex/Stripe connector, local JSON | |

## Tech Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Runtime | Cloudflare Workers; Node (tooling, tests, local PC mode) | `compatibility_date` landing 2025-01-01, dashboard 2026-10-01; Node 24+ |
| Framework | None — plain HTML/CSS/vanilla JS; vendored Swiper, AOS, fonts | — |
| Database | Cloudflare D1 (landing); SQLite-backed Durable Object (dashboard) | DO migration `v1` |
| Messaging / Queue | Stripe webhooks plus Durable Object alarms and Cron (no queue) | Stripe API `2026-12-16.endive` / `2026-10-28.preview` |
| Build / CI-CD | `wrangler` ^4.45.0, `miniflare` 4.20260616.0, `node --test`, Playwright (dashboard UI tests); GitHub Actions deploys both Workers (the dashboard after its non-browser tests) | — |

## Entry Points

| Entry point | Type (HTTP / cron / queue / CLI / webhook) | Auth | Notes |
|-------------|--------------------------------------------|------|-------|
| Landing `POST /api/waitlist` | HTTP | None. Checks same origin, a honeypot field and input validation | Before `LAUNCH_AT`, `/` returns 302 to `/lansare/` |
| Landing `/api/waitlist/*`, `/api/qr/links*` | HTTP (admin) | Shared `EXPORT_KEY` as a Bearer token (legacy `?key=` still accepted) | |
| Landing `GET /qr/<slug>` and static assets | HTTP | Public | `run_worker_first=true`: every request goes through the Worker |
| Dashboard `/`, `/api/*` | HTTP | Cloudflare Access JWT plus a role; data APIs also need `X-Green-Go: 1` and the same origin | Admin only: `/api/snapshot`, `/api/refresh`, `/api/forecast` |
| Dashboard `POST {EVENTS_ORIGIN}/stripe` | Webhook | Stripe signature (HMAC) | Separate custom domain |
| Dashboard `scheduled()` | Cron | — | Hourly sync; 12:00 audit and restaurant book |
| Local `server.mjs` / `.cmd` launchers | Loopback HTTP / CLI | Per-PC local id, exact Host, `Origin: null` | Windows PC only |

## Key Data Flows

### Flow 1: Pre-launch waitlist signup

```mermaid
sequenceDiagram
    participant V as Visitor (lansare/)
    participant L as Landing Worker
    participant D as D1 waitlist
    participant B as greengo-backend /api/email
    participant R as Resend
    V->>L: POST /api/waitlist {email, phone?, consent}
    L->>D: INSERT OR IGNORE (UNIQUE email)
    L->>B: GET notify team (15 s timeout)
    L-)R: welcome email (waitUntil, new rows only)
    L-->>V: {ok, emailed, duplicate}
```

**Main failure mode:** not atomic — if the notification fails the client gets 502 though the row is stored; a
retry returns `duplicate` and no welcome email is sent. Resend failures are silent.

### Flow 2: Dashboard revenue sync (live mode)

```mermaid
sequenceDiagram
    participant S as Stripe
    participant W as Dashboard Worker
    participant O as DO GreenGoStore (LiveJobs)
    S->>W: webhook POST /stripe (or cron / owner refresh)
    W->>O: record event digest, bump revision, set alarm
    O->>S: GET /v1/charges (≤40×100) + Data Queries at 12:00
    O->>O: validate → readyToPublish → transaction replace snapshot
    O-->>W: snapshot / status for UI polls
```

**Main failure mode:** Stripe errors are classified `RETRY`/`ACCESS`/`INCOMPLETE`; `RETRY` is retried 3× (5/15/60 s)
then `FAILED`. The no-regression guard keeps the last good snapshot; failures show only as in-app status/history.
The SQL-only `Jobs` fallback does not share this backoff: menu retry after 15 s, `done:false` polled up to 20 s.

### Flow 3: Comenzi LIVE (deliveries and couriers)

```mermaid
sequenceDiagram
    participant U as Owner/Partner UI
    participant W as Dashboard Worker
    participant B as greengo-backend
    U->>W: GET /api/deliveries, /api/couriers (polled)
    W->>B: POST /api/users/login (admin service account, once per session)
    W->>B: POST /api/deliveries/search, GET /api/admin/couriers (admin JWT; 8 s / 4.5 s)
    W->>B: GET /api/users/available-couriers (no auth, only if the roster fails)
    W-->>U: rows (polled every 60 s, cached 55 s) or 503 / roster or public courier count
```

**Main failure mode:** if the backend is unavailable or a list is paginated, the feed returns 503 (never an
empty list). The backend URL is hard-coded to production, so there is no staging path ⚠️.

## Cross-Cutting Concerns

| Concern | How it's applied (where it lives) | Scope |
|---------|-----------------------------------|-------|
| Authentication | Landing: shared `EXPORT_KEY`, compared via constant-time SHA-256 (`src/worker.js`). Dashboard: Cloudflare Access plus in-Worker RS256 JWT check (`cloud/access.mjs`), applied before any asset is served. Webhook: Stripe HMAC (`cloud/webhook.mjs`). | Mixed (per unit, centralized within each) |
| Authorization | Dashboard: every address in `PARTNER_EMAILS` → admin, everyone else denied (the `partner` view remains in the UI but is no longer assigned). Admin-only routes are checked in `cloud/worker.mjs`. The landing has a single admin key. | Centralized per unit |
| Logging | Bare `console.error`/`warn` only; many `catch {}` blocks return errors without logging. Dashboard sync outcomes go to the DO history (last 20 runs). | Absent / ad hoc |
| Error handling | Landing returns a JSON envelope `{ok:false,error}`. The dashboard fails closed: any exception → 503 and auth failure → deny. Per-call `AbortController` timeouts; retries only in the sync runners. | Per-module |
| Configuration | `wrangler.toml` vars and bindings (prod/staging) for the landing. The dashboard uses a gitignored `cloud/wrangler.toml` built from the example, with `keep_vars`. The secrets present decide the feature level (SQL → direct → live). | Per-unit |
| Security / exposure ⚠️ | Landing serves `[assets] directory="."`, and `.assetsignore` does not exclude `_mapping/`, `.github/`, root `*.md` docs (incl. this file) or `3_d_carousel_gallery_html.html` — they become public on green-go.ro after the next deploy. Contact form sends PII in a GET query string (`no-cors`, success assumed). | Landing unit |
| Operational risks ⚠️ | CI deploys with no test gate and unpinned `npx wrangler`; dashboard `[observability] enabled=false`; staging D1 binding has no `database_id`; QR daily stats use a fixed +2h offset (wrong under DST); Google Play link points at staging package `green.go.staging`. | Both units |
