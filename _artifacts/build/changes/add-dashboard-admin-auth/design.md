# Solution Design: Dashboard Admin Auth and Secured Courier Roster

---

## Approach

**Selected: Shared Worker auth module + dedicated backend admin roster endpoint**
- Optimizes for: one login and one token per Durable Object instance shared by both feeds. All of the auth state (token, expiry, in-flight login, back-off) lives in one small module that can be unit-tested with an injected `fetch` and clock.
- Tradeoffs: the token lives only in memory, so a Durable Object eviction or redeploy costs one extra login. That is acceptable because login is cheap and ADMIN logins skip OTP.
- Backend: a new `GET /api/admin/couriers` built on `secureBaseEndpoint` + `JWTService.verifyToken(token, Role.Admin)`, matching the existing admin endpoints (`getTariffs`, `ReportController`, `SpvEndpoints`). The backend returns stored names, and the Worker shortens them before anything reaches the browser (Decision 9).
- Principles: one source of truth for auth state; fail closed (no roster without valid admin credentials); keep the public guest-checkout count untouched.

**Discarded:**
- **Each feed logs in separately.** Simpler wiring, but it doubles the logins and duplicates the cache and back-off logic, and the two copies could drift.
- **Token persisted in Durable Object storage.** It would survive evictions, but the token would sit at rest, which `dashboard-backend-auth` forbids, and the benefit is small.
- **Securing the existing `/api/users/available-couriers`.** Guest checkout (`CheckoutPage.scala`) uses it anonymously (Decision 1).

---

## Affected Layers and Integrations

- **Backend HTTP endpoints (`modules/common/.../endpoints/UserEndpoints.scala`)** — add: `getCourierRosterEndpoint`, `GET /api/admin/couriers`. It returns `CourierRosterResponse` and sets a fixed `Cache-Control: no-store` header on success and endpoint-produced error outputs.
- **Backend DTOs (`modules/common/.../responses/Response.scala`)** — add: `CourierRosterResponse(asOf: Instant, couriers: List[CourierRosterEntry])` and `CourierRosterEntry(id: Long, name: Option[String], available: Boolean)`, with zio-json and Tapir schema derivation.
- **Backend controller (`UserController.scala`)** — add: a route that authenticates with `jwtService.verifyToken(token, Role.Admin)` in the security logic and delegates to the service.
- **Backend service (`UserService.scala`)** — add: `getCourierRoster: Task[CourierRosterResponse]`, which reads couriers, maps them to entries sorted by id and stamps `asOf`.
- **Backend persistence (`PersistenceLive.getCouriers`)** — reuse the existing query and sort by id in the service (no schema change, no migration).
- **Worker auth (`dashboard/cloud/backend-auth.mjs`)** — add: `adminEnabled(env)`, `createBackendAuth(env, {fetch, now})` → `{authorizedFetch(url, init)}`, with the token cache, single-flight login, refresh margin, 401 retry and back-off.
- **Worker delivery feed (`dashboard/cloud/deliveries.mjs`)** — modify: `deliveriesEnabled` uses `adminEnabled`, and `load()` calls `authorizedFetch` instead of a static Bearer token.
- **Worker courier feed (`dashboard/cloud/couriers.mjs`)** — modify: fixed path `/api/admin/couriers`, a new payload validator, shortens names with `displayName(id, name)`, forwards `{name, available}`, and drops `GREENGO_COURIERS_PATH`/`GREENGO_COURIERS_TOKEN`.
- **Worker Durable Object (`dashboard/cloud/worker.mjs`)** — modify: builds one `backendAuth` per Durable Object instance and passes it to both `CourierFeed` and `DeliveryFeed`.
- **Dashboard UI (`dashboard/src/couriers-view.js`)** — modify: lists every courier with "Disponibil"/"Indisponibil", keeps `[data-available-count]`, and removes the online counter and labels.
- **Delivery backend `POST /api/users/login`** — consumes: the existing endpoint, unchanged.
- **Cloudflare secrets** — add `GREENGO_ADMIN_EMAIL`, `GREENGO_ADMIN_PASSWORD`; drop `GREENGO_DELIVERIES_TOKEN`, `GREENGO_COURIERS_TOKEN`, `GREENGO_COURIERS_PATH`.
- **Postgres (ops)** — add: a one-off manual SQL insert for the ADMIN service account, documented as a runbook. No Flyway migration (Decision 2).

---

## Patterns

- **Tapir secure endpoint + role check in security logic**: same as `getTariffs`: `.serverSecurityLogic(token => jwtService.verifyToken(token, Role.Admin).either)`.
- **Fixed response header on success and error outputs**: `.out(header("Cache-Control","no-store"))` and `.errorOut(header("Cache-Control","no-store"))` on the standard `secureBaseEndpoint`. A missing `Authorization` header is still answered by the global decode-failure handler without the header, which is accepted in Decision 11.
- **Single-flight promise cache (Worker)**: the same pattern as `DeliveryFeed.#pending`, applied to login.
- **Dependency injection for tests**: `createBackendAuth(env, {fetch, now})` takes `fetch` and `now`, matching how the existing feed tests stub `globalThis.fetch`.

---

## Decision Tracker

| # | Decision | Status | Recommendation |
|---|----------|--------|----------------|
| 1 | Add a new ADMIN-only roster endpoint; keep the public count open | Confirmed | Guest checkout depends on the public count |
| 1b | Drop `online` from the payload; show only names + available | Confirmed | No presence tracking exists in the backend |
| 2 | Dedicated ADMIN service account via manual SQL insert; Worker secrets `GREENGO_ADMIN_EMAIL`/`GREENGO_ADMIN_PASSWORD` | Confirmed | Least privilege by audit trail; no OTP for employees |
| 3 | Remove `GREENGO_DELIVERIES_TOKEN`, `GREENGO_COURIERS_TOKEN`, `GREENGO_COURIERS_PATH` | Confirmed | Both feeds use the login JWT; fixed roster path |
| 4 | Token cache in Durable Object memory only, refreshed 5 min before expiry, 60 s login back-off | Confirmed | From discovery (spec `dashboard-backend-auth`) |
| 5 | Endpoint path `GET /api/admin/couriers` | Confirmed | Matches the existing `/api/admin/spv/...` convention |
| 6 | Fall back to the public count with `rosterUnavailable:true` when the roster fails | Confirmed | The panel keeps showing an available count during auth outages |
| 7 | Shared `backend-auth.mjs` module used by both feeds | Confirmed | One login per Durable Object instance; single place for retry and back-off |
| 8 | Status for a valid non-ADMIN token | Confirmed | Keep the backend convention (**401**). The Worker treats a 401 on a freshly issued token as an auth failure and enters the 60 s back-off |
| 9 | Where name reduction runs | Revised: Worker | The backend returns the stored name or `null`; the Worker's pure `displayName(id, name)` shortens it and applies the `Curier #<id>` fallback |
| 10 | Roster ordering | Confirmed | Ascending by courier id (stable and deterministic; the Worker keeps backend order) |
| 11 | `Cache-Control: no-store` scope | Revised: endpoint-produced responses only | 200 and token-rejection 401s carry `no-store`; the global missing-bearer 401 is exempt (no courier data) |

---

## Risks and Side Effects

| Risk / Side Effect | Likelihood | Impact | Mitigation |
|--------------------|-----------|--------|------------|
| Admin JWT is valid for 10 days (`JWT_TTL` 864000 s); a leaked token grants full admin | Low | High — full admin API access | Token lives only in Durable Object memory, never logged; dedicated account can be disabled; rotation runbook (change password → `wrangler secret put` → redeploy) |
| `/api/users/login` has no rate limit; a misconfigured Worker could hammer it | Medium | Medium — log noise, DB load | 60 s back-off after a failed login; one in-flight login; 401-on-fresh-token also backs off (Decision 8) |
| Password with JSON-special characters breaks hand-built bodies | Low | Low — feeds disabled | Build the body with `JSON.stringify({email,password})`; test with quotes and backslashes |
| Service account demoted or deleted | Low | Medium — roster and deliveries unavailable | Fail closed: `rosterUnavailable:true` + public count; deliveries show the existing error state |
| Removing legacy secrets breaks the deployed Worker until the new secrets are set | Medium | Medium — feeds go to `configured:false` | Deploy order in the runbook: create the account → put the new secrets → deploy the Worker → delete the old secrets |
| Full courier names now reach the Worker (an admin-only call) | Low | Low — names stay server-to-server | The Worker shortens names before caching or forwarding; unit test that the full name never appears in `/api/couriers` |
