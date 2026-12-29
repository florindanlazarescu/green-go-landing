# System Model

How the dashboard Worker authenticates to the delivery backend, and how the two services interact for the courier and delivery feeds.

---

## Authorization

**AdminLogin (Worker → backend credentials)**
- Credentials come from the Worker secrets `GREENGO_ADMIN_EMAIL` and `GREENGO_ADMIN_PASSWORD`. They belong to a dedicated `EndUser` with role ADMIN, created once by a manual SQL insert (runbook in `dashboard/cloud/comenzi-live.md`).
- ADMIN is an employee role, so `UserService.loginUser` answers `action:"authenticated"` with no OTP step.
- The resulting JWT (claims: `sub` = user id, `role` = `ADMIN`, `exp`) is held only in the `BackendAuth` instance in Durable Object memory. Neither the JWT nor the password is ever written to storage, logs or Worker responses.

**AdminBearer (backend enforcement)**
- The endpoint is built on `secureBaseEndpoint` (`auth.bearer[String]`), with `.serverSecurityLogic(token => jwtService.verifyToken(token, Role.Admin).either)`, the same pattern as `getTariffs`.
- `JWTService.verify` raises `UnauthorizedException` for a bad signature, an expired token or a role ≠ ADMIN. All three map to **401** (Decision 8).
- A missing header is rejected by Tapir's decode-failure handler before the security logic runs.
- An unauthorized caller receives no courier data. The public count `GET /api/users/available-couriers` stays unauthenticated for guest checkout.

**Dashboard session (browser → Worker)**: unchanged (`access.mjs`). The browser never sees the backend credentials or the JWT.

---

## Interaction Flows

### Cold start: first feed reads after deploy or eviction

```mermaid
sequenceDiagram
    participant UI as Dashboard UI
    participant W as Worker (GreenGoStore)
    participant A as BackendAuth
    participant B as Delivery backend

    par Delivery panel
        UI->>W: GET /api/deliveries
        W->>A: authorizedFetch(/api/deliveries/search)
    and Courier panel
        UI->>W: GET /api/couriers
        W->>A: authorizedFetch(/api/admin/couriers)
    end
    A->>B: POST /api/users/login {email,password} (single flight)
    B-->>A: 200 {action:"authenticated", token, userToken.expires}
    A->>B: POST /api/deliveries/search (Bearer JWT)
    A->>B: GET /api/admin/couriers (Bearer JWT)
    B-->>A: 200 deliveries
    B-->>A: 200 roster (Cache-Control: no-store)
    A-->>W: Responses
    W-->>UI: normalized deliveries / {asOf, couriers:[{name,available}]}
```

### Roster unavailable: fallback to the public count

```mermaid
sequenceDiagram
    participant W as CourierFeed
    participant A as BackendAuth
    participant B as Delivery backend

    W->>A: authorizedFetch(/api/admin/couriers)
    alt Back-off active or login fails
        A-->>W: null
    else 401 on a freshly issued token (account lost ADMIN)
        A->>B: GET /api/admin/couriers
        B-->>A: 401
        A-->>W: null (60 s back-off)
    end
    W->>B: GET /api/users/available-couriers (no auth)
    B-->>W: 200 3
    W-->>W: {asOf, available:3, rosterUnavailable:true}
```

### Integration Points

| Call | Type | On Failure | Fallback |
|------|------|-----------|----------|
| BackendAuth → `POST /api/users/login` | Blocking, 5 s timeout | No token; 60 s back-off | Feeds report unavailable or fall back to the count |
| CourierFeed → `GET /api/admin/couriers` | Blocking, 4.5 s timeout | Roster rejected | Public count with `rosterUnavailable:true` |
| CourierFeed → `GET /api/users/available-couriers` | Blocking, 4.5 s timeout | `null` feed | UI error state; retries in 3 s (Worker) or 15 s (UI) |
| DeliveryFeed → `POST /api/deliveries/search` | Blocking, 8 s timeout | Snapshot unavailable | UI "unavailable" state (unchanged) |

---

## Rollout

There is no feature flag. The deploy order is part of the runbook:
1. Insert the ADMIN service account (SQL).
2. Deploy the backend with `GET /api/admin/couriers`.
3. `wrangler secret put GREENGO_ADMIN_EMAIL` and `GREENGO_ADMIN_PASSWORD`.
4. Deploy the Worker.
5. `wrangler secret delete` the three legacy secrets.

If the Worker ships before step 2, the courier panel shows the count fallback with `rosterUnavailable:true` (the endpoint returns 404) while the delivery feed already works.
