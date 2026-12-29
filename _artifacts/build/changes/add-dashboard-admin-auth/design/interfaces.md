# Interfaces

All interfaces this change introduces or modifies, grouped by boundary.

---

### HTTP API — Delivery backend (Dashboard Worker → `app.green-go.ro`)

**`getCourierRosterEndpoint`** — `GET /api/admin/couriers` *(new; `UserEndpoints.scala`, served by `UserController.getCourierRoster`)*
- Input: none (no query, no body)
- Auth: **AdminBearer** (see system-model.md › Authorization)
- Returns: `200 application/json` with header `Cache-Control: no-store` and this body: `CourierRosterResponse`
  ```
  { "asOf": "<ISO-8601 UTC instant>",
    "couriers": [ { "id": <Long, >0>, "name": <String | null>, "available": <Boolean> } ] }
  ```
  `couriers` holds every `EndUser` with `userRole = COURIER`, sorted by `id` ascending, with no pagination. `name` is the stored `end_user.name`, or `null` when none is stored.
- Errors:
  - `401` with `Cache-Control: no-store` (`UnauthorizedException` from the security logic) when the token is invalid, expired, wrongly signed, or carries a non-ADMIN role.
  - A rejection from the global decode-failure handler, without `no-store`, when the `Authorization` header is missing (Decision 11).
  - `500` on a persistence failure.
- Used by: `CourierFeed` (Worker)
- Scala types (`modules/common/.../responses/Response.scala`):
  - `final case class CourierRosterEntry(id: Long, name: Option[String], available: Boolean)` (JSON codec and Schema derived like the neighbouring responses)
  - `final case class CourierRosterResponse(asOf: Instant, couriers: List[CourierRosterEntry])`
- Service: `UserService.getCourierRoster: Task[CourierRosterResponse]` (reuses `Persistence.getCouriers`)
- Registration: added to `UserController.routes`

**`loginUserEndpoint`** — `POST /api/users/login` *(existing, unchanged; consumed for the first time by the Worker)*
- Input: `LoginRequest { "email": String, "password": String }`
- Auth: none
- Returns, as used by the Worker: `200 application/json`, `LoginResponse` with `action: "authenticated"`, `token: <JWT>` and `userToken.expires: <epoch seconds>`. All other fields are ignored.
- Errors: `401` for wrong credentials. A `200` with any other `action` (OTP flow) is treated by the Worker as a failure.
- Used by: `BackendAuth` (Worker)

**`getAvailableCouriersEndpoint`** — `GET /api/users/available-couriers` *(existing, unchanged, stays public)*
- Used by: guest checkout and the `CourierFeed` fallback

**`searchDeliveriesEndpoint`** — `POST /api/deliveries/search` *(existing backend contract unchanged)*

#### Changes from Current (Worker usage)

- **[modify]** Auth: a static `GREENGO_DELIVERIES_TOKEN` bearer → the Admin JWT obtained by `BackendAuth`.

---

### Worker modules (Durable Object `GreenGoStore` → `dashboard/cloud/*.mjs`)

**`adminEnabled(env)`** *(new; `backend-auth.mjs`)*
- Input: `env` (Worker bindings)
- Returns: `true` only when `GREENGO_ADMIN_EMAIL` and `GREENGO_ADMIN_PASSWORD` are both non-empty strings after trimming
- Used by: `deliveriesEnabled`, `CourierFeed`

**`createBackendAuth(env, {fetch?, now?})`** *(new; `backend-auth.mjs`)*
- Input:
  - `env` — the Worker bindings
  - `fetch` — defaults to `globalThis.fetch`
  - `now` — defaults to `Date.now`; both are injectable for unit tests
- Returns: a `BackendAuth` object with one method:
  - `authorizedFetch(url: string, init: RequestInit): Promise<Response | null>`
    - Adds the header `Authorization: Bearer <jwt>` and performs the request.
    - Resolves to the upstream `Response` for any status other than a handled 401.
    - Resolves to `null` when no token is available (credentials missing, login failed, back-off active) or when the 401 rule ends in failure (behavior.md › Authorized Request).
    - Never rejects for auth reasons. Network or timeout errors of the feed request itself propagate as rejections, as they do today.
- Auth: owns the **AdminLogin** credentials
- Used by: `CourierFeed`, `DeliveryFeed`

**`GreenGoStore` constructor** *(modify; `worker.mjs`)*

#### Changes from Current

- **[add]** Behavior: `this.auth = createBackendAuth(env)`, one per Durable Object instance.
- **[modify]** Behavior: `new CourierFeed(env)` → `new CourierFeed(env, this.auth)`, and `new DeliveryFeed(env)` → `new DeliveryFeed(env, this.auth)`.

**`deliveriesEnabled(env)`** *(modify; `deliveries.mjs`)*

#### Changes from Current

- **[modify]** Behavior: a regex check of `GREENGO_DELIVERIES_TOKEN` → `adminEnabled(env)`.

**`DeliveryFeed(env, auth)`** *(modify; `deliveries.mjs`)*

#### Changes from Current

- **[add]** Input: an `auth: BackendAuth` constructor argument.
- **[modify]** Behavior: `load()` calls `auth.authorizedFetch(endpoint, {...})` without its own `Authorization` header. A `null` result is treated like any other upstream failure, so the snapshot reports unavailable.
- **[drop]** Input: `env.GREENGO_DELIVERIES_TOKEN`.

**`CourierFeed(env, auth)`** *(modify; `couriers.mjs`)*

#### Changes from Current

- **[add]** Input: an `auth: BackendAuth` constructor argument.
- **[add]** Export: `displayName(id, name)` (pure function; behavior.md › Shared Algorithms).
- **[modify]** Behavior: the roster path is fixed to `/api/admin/couriers` and fetched through `auth.authorizedFetch` (4.5 s timeout). The fallback sets `rosterUnavailable: true` when `adminEnabled(env)`.
- **[drop]** Input: `env.GREENGO_COURIERS_PATH`, `env.GREENGO_COURIERS_TOKEN`.

---

### Worker HTTP (Dashboard browser → Worker)

**`GET /api/couriers`** *(modify; `worker.mjs` → `CourierFeed.read()`)*
- Input: none. Same-origin with the `X-Green-Go: 1` header, as today.
- Auth: dashboard session (unchanged)
- Returns one of:
  - Roster: `{ "asOf": ISO, "couriers": [ { "name": String, "available": Boolean } ] }`
  - Count: `{ "asOf": ISO, "available": Int, "rosterUnavailable"?: true }`
  - `null` when both the roster and the count fail (unchanged)
- Used by: `watchCouriers` (`couriers-view.js`)

#### Changes from Current

- **[drop]** Output: `couriers[].online`.
- **[modify]** Output: `couriers[]` now contains every courier, available and unavailable, in id order, with names shortened by `displayName`. Before, it contained only online or available couriers with the full validated name.

**`GET /api/deliveries`** *(contract unchanged)*. `{configured:false}` is now driven by `adminEnabled(env)`.

---

### Configuration (Operator → Worker secrets)

| Secret | Status | Constraint |
|--------|--------|------------|
| `GREENGO_ADMIN_EMAIL` | [add] | non-empty; email of the dedicated ADMIN service account |
| `GREENGO_ADMIN_PASSWORD` | [add] | non-empty; sent only in the login body |
| `GREENGO_DELIVERIES_TOKEN` | [drop] | ignored if still present |
| `GREENGO_COURIERS_TOKEN` | [drop] | ignored if still present |
| `GREENGO_COURIERS_PATH` | [drop] | ignored if still present |
| `GREENGO_DELIVERIES_INTERVAL`, `GREENGO_PICKUP_IS_NAME` | unchanged | — |
