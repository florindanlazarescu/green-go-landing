## 1. Backend: Admin-only courier roster endpoint (`/Users/danlazarescu/green_delivery/delivery`)
> **Skills**: `zio-reference`, `zio-knowledge`

- [x] 1.1 Add the `CourierRosterEntry` and `CourierRosterResponse` response types to the common module
- [x] 1.2 Add `getCourierRoster` to `UserService` (interface and live implementation), returning all couriers sorted by id with an `asOf` timestamp
- [x] 1.3 Define `GET /api/admin/couriers` on the secure base endpoint in `UserEndpoints`, with `Cache-Control: no-store` on success and on token-rejection responses
- [x] 1.4 Implement `UserController.getCourierRoster` with the ADMIN-role security logic, and register it in the controller routes
- [x] 1.5 Unit tests: the service (ordering, `null`/absent name, empty list, persistence failure) and the controller (ADMIN allowed; COURIER/CLIENT/MERCHANT, expired and invalid tokens rejected with 401; `no-store` present). Extend `UserControllerCoverageSpec` and the service tests
- [x] 1.6 Integration tests in `IntegrationTestSuite`: an ADMIN login followed by a roster read returns seeded couriers in id order with only `id`, `name` and `available`; a courier token gets 401; a missing token is rejected; the public `available-couriers` count stays unauthenticated and unchanged
- [x] 1.7 Update the backend docs: the endpoint row in `ARCHITECTURE.md`/`INTEGRATIONS.md`, and a service-account runbook (SQL insert of a dedicated ADMIN `EndUser`, password rotation, revocation by rotating the JWT signing secret)

**Validation**
- [x] 1.8 From the backend repo, run `sbt test` and then `sbt "it/test"` (Testcontainers env: `DOCKER_HOST=unix://$HOME/.rd/docker.sock`, `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock`, `TESTCONTAINERS_HOST_OVERRIDE=localhost`). Repair all compiler and test failures, then rerun until the phase is green. Escalate only non-recoverable external blockers or unresolved product decisions.

>>> [checkpoint] User review: backend contract before the Worker consumes it

## 2. Dashboard Worker: Admin login and authorized delivery feed

- [x] 2.1 Create `dashboard/cloud/backend-auth.mjs` exporting `adminEnabled(env)` and `createBackendAuth(env, {fetch, now})`, which provides `authorizedFetch` with an in-memory token cache, 5-minute refresh margin, single in-flight login, retry-once on a stale-token 401, 60 s back-off on login failure or a fresh-token 401, and no login on 403
- [x] 2.2 Create one auth instance per `GreenGoStore` Durable Object in `worker.mjs`, and pass it to `DeliveryFeed` and `CourierFeed`
- [x] 2.3 Switch `deliveries.mjs` to `adminEnabled` and `authorizedFetch`; remove every use of `GREENGO_DELIVERIES_TOKEN`
- [x] 2.4 Unit tests (new `dashboard/tests/backend-auth.mjs`, run with `node --test`):
  - `adminEnabled` cases
  - login request shape, including a password with special characters
  - rejection of non-`authenticated` actions, malformed tokens, missing expiry and too-short expiry
  - earliest-expiry selection and refresh at the 5-minute margin
  - concurrent callers sharing one login
  - stale-token 401 → one re-login and retry; fresh-token 401 → null and 60 s back-off; 403 → passed through without login
  - no secrets in thrown errors or logs
- [x] 2.5 Update `dashboard/tests/deliveries.mjs` to configure admin credentials and a simulated login instead of the static token. Keep existing normalization assertions intact. Add cases for "credentials absent → not configured" and "login failure → unavailable, never empty"
- [x] 2.6 Integration tests: update `dashboard/tests/cloud-integration.mjs` (Miniflare) so the simulated backend serves the login and checks the Bearer on the delivery search, covering one login shared by both feeds after a cold start and the unavailable state on a login failure
- [x] 2.7 Update the Worker docs and config for the delivery-feed credential change: the env/secrets table in `dashboard/cloud/comenzi-live.md`, `wrangler.example.toml`, the `README.md` secrets lines, and the landing `ARCHITECTURE.md`/`INTEGRATIONS.md` references to `GREENGO_DELIVERIES_TOKEN`

**Validation**
- [x] 2.8 From `dashboard/`, run `node cloud/prepare.mjs`, `node --test tests/backend-auth.mjs tests/deliveries.mjs`, `node tests/cloud-integration.mjs` and `node tests/live-integration.mjs`. Repair all failures and rerun until green. Escalate only non-recoverable external blockers or unresolved product decisions.

## 3. Dashboard: Secured courier roster feed and panel

- [x] 3.1 In `couriers.mjs`, fetch the roster from the fixed `/api/admin/couriers` path through `authorizedFetch`. Replace the roster parser to accept `name: string|null` and ignore `online` and every other extra field. Add and export `displayName(id, name)`. Set `rosterUnavailable` only when admin credentials are configured. Keep the cache limits
- [x] 3.2 Remove the `GREENGO_COURIERS_PATH`/`GREENGO_COURIERS_TOKEN` handling and the old `online` filtering logic (superseded code)
- [x] 3.3 Update `dashboard/src/couriers-view.js`: list every courier with "Disponibil"/"Indisponibil", show a single `[data-available-count]` with the "Disponibilitate declarată în aplicația GreenGO" subtitle, and remove the online count, its heading and the "conexiune neconfirmată" label
- [x] 3.4 Unit tests in `dashboard/tests/couriers.mjs`:
  - `displayName` (one word, several words, extra whitespace, `null`/empty, `@`, `<`/`>`, control characters, five digits, more than 100 characters)
  - roster parsing (id order kept, private fields dropped, duplicate id, stale or future `asOf`, non-boolean `available`, invalid `name` type)
  - fallback with and without credentials (login failure, fresh-token 401, 403, timeout, non-JSON, 404)
  - the cache ceiling
  - Replace the legacy env setup with admin credentials and a simulated login
- [x] 3.5 Integration tests:
  - `dashboard/tests/orders-ui.mjs`: the roster panel renders names and states with no online count; the count-only fallback renders unchanged; a non-string name or non-boolean `available` shows the error state
  - `dashboard/tests/cloud-integration.mjs`: `/api/couriers` returns `{asOf, couriers:[{name, available}]}` from the secured endpoint, and falls back to the public count with `rosterUnavailable:true`
- [x] 3.6 Update docs: the example payload in `curieri-backend.md` (drop `online`, add `name: null` and the Admin-auth note), the courier-feed description in `dashboard/cloud/comenzi-live.md`, and the courier references in the landing `ARCHITECTURE.md`/`INTEGRATIONS.md`. Rebuild derived dashboard output with `node build.mjs --check`

**Validation**
- [x] 3.7 Full validation, all from `dashboard/` except the root test:
  - `node cloud/prepare.mjs`
  - `node --test tests/backend-auth.mjs tests/deliveries.mjs tests/couriers.mjs`
  - `node tests/cloud-integration.mjs`, `node tests/live-integration.mjs` and `node tests/orders-ui.mjs`
  - `node build.mjs --check`
  - root `npm test`
  - Search the repo for leftover `GREENGO_COURIERS_*`, `GREENGO_DELIVERIES_TOKEN` and `data-online-count` references, outside historical change artifacts
  - Repair all failures and rerun until the change is green. Escalate only non-recoverable external blockers or unresolved product decisions.
- [ ] 3.8 Manual check with `wrangler dev` against a backend that has the new endpoint and a test ADMIN account: the delivery panel loads, the courier panel lists shortened names, and removing the credentials shows the unconfigured states — pending: needs a real backend + test ADMIN account (not available in the agent environment)

**Deferred (post-PR, out of scope):** creating the production service account, setting and deleting Wrangler secrets, and the backend-then-Worker deploy order.
