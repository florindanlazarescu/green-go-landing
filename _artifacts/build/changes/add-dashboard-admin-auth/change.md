# Change: Dashboard authenticates to the delivery backend as an Admin and reads a secured courier roster

## Source Story
As the GreenGO owner, I want the private dashboard Worker (`greengo-dashboard`) to obtain an Admin token by logging in to the delivery backend (`/Users/danlazarescu/green_delivery/delivery`) with a dedicated ADMIN service account, so that "Comenzi LIVE" can fetch the active deliveries and a named list of couriers with their availability. The named courier list must only be readable by an Admin; today the dashboard can only use the public courier count. The public count stays as it is because the guest checkout depends on it.

## In Scope
- **Backend:** add a new ADMIN-only endpoint `GET /api/admin/couriers`. It returns `{"asOf": <ISO-8601 UTC>, "couriers": [{"id": <int>, "name": <string>, "available": <bool>}]}` with `Cache-Control: no-store`. A missing or invalid token gets 401. A valid token without the ADMIN role gets 403.
- **Backend:** courier names in that response are privacy-reduced to first name plus last initial. When a courier has no name, the backend uses `Curier #<id>`. The response contains no email, phone or location.
- **Backend:** `GET /api/users/available-couriers` stays public and its response is unchanged.
- **Backend:** add a runbook documenting how to create the dedicated ADMIN service account (for example `dashboard@green-go.ro`) with a manual SQL insert. The account is not created by a Flyway migration.
- **Dashboard Worker:** log in with `POST /api/users/login` using the new Worker secrets `GREENGO_ADMIN_EMAIL` and `GREENGO_ADMIN_PASSWORD`.
  - Keep the returned JWT in memory only, until shortly before it expires.
  - Share one in-flight login between concurrent callers.
  - After an upstream 401, discard the token and log in again once.
  - After a failed login, wait before trying again so the login endpoint is never hammered.
- **Dashboard Worker:** both feeds (`/api/deliveries/search` and `/api/admin/couriers`) use the login-obtained JWT.
- **BREAKING (dashboard config):** remove the secrets `GREENGO_DELIVERIES_TOKEN` and `GREENGO_COURIERS_TOKEN` and the var `GREENGO_COURIERS_PATH`. The roster path is fixed to `/api/admin/couriers`.
- **Dashboard Worker and UI:** the courier roster no longer carries `online`.
  - The Worker validates and forwards `{name, available}` for every courier.
  - The panel lists every courier by name with an Available or Unavailable label, plus a count of available couriers.
  - The "online confirmed" count and the "connection unconfirmed" label are removed.
- **Dashboard Worker:** when the roster cannot be read (login failure, 401/403, timeout or invalid payload), keep the existing fallback to the public count with `rosterUnavailable: true`.
- **Docs:**
  - Update `dashboard/cloud/comenzi-live.md`, `curieri-backend.md`, `README.md`, `wrangler.example.toml`, and the repo `INTEGRATIONS.md` and `ARCHITECTURE.md`.
  - Update the backend docs for the new endpoint and the service-account runbook.

## Out of Scope
- Courier presence, heartbeat or last-seen tracking (the `online` field). It is deferred; the field is removed rather than stubbed.
- Securing or changing `GET /api/users/available-couriers` or the guest checkout.
- Refresh tokens, login rate-limiting or account lockout in the backend.
- An admin-creation API endpoint, or seeding the account through a Flyway migration.
- Changing the delivery search payload or `DeliveryFeed` cadence.
- Calling `POST /api/users/check-in` from the portal (still forbidden).

## User Journey

> End-to-end flow from the user's perspective: what the user sees, does and encounters.

**Entry point:** The owner or a partner opens the private dashboard (behind Cloudflare Access) and goes to "Comenzi LIVE".

**Main path:**
1. The dashboard loads "Comenzi LIVE". The Worker has no cached Admin JWT, so it logs in once with the service account and caches the token in memory.
2. The "În lucru" list shows active deliveries, fetched with the Admin JWT.
3. The "Curieri disponibili" panel lists each courier by name (for example "Daria", "Victor") with "Disponibil" or "Indisponibil", plus the number of available couriers. It refreshes every 15 s using the cached token.

**Alternate paths:**
- No couriers exist: the panel shows the empty state.
- The token is close to expiry: the Worker logs in again before using it, and the user notices nothing.
- The backend rejects the token with 401 (for example after a secret rotation): the Worker logs in again once and retries the request once.

**Failure paths:**
- Admin secrets are missing, or the login is rejected:
  - The delivery list shows its existing "unavailable" state; it never shows "no active orders".
  - The courier panel falls back to the public count with "Lista nominală este temporar indisponibilă."
  - No further login attempt is made until the back-off elapses.
- The service account loses its ADMIN role (403): same fallback as above; the Worker does not loop on logins.
- The backend is down or times out: existing error and retry behavior applies.

## Decisions
1. **Secure the courier roster:** add a new ADMIN-only endpoint and leave the public count untouched. (User decision #1, option D.)
2. **Roster payload:** drop `online` from the payload. Return only `id`, `name` and `available`. (User decision #1b.)
3. **Admin account:** a dedicated ADMIN service account, created by a manual SQL insert. Its credentials are stored as the Worker secrets `GREENGO_ADMIN_EMAIL` and `GREENGO_ADMIN_PASSWORD`. (User decision #2.)
4. **Static tokens:** remove `GREENGO_DELIVERIES_TOKEN`, `GREENGO_COURIERS_TOKEN` and `GREENGO_COURIERS_PATH`. Both feeds use the login JWT and the roster path is fixed. (User decision #3.)
5. **Endpoint path:** `GET /api/admin/couriers`. This matches the existing `/api/admin/...` convention used by `SpvEndpoints`. (Confirmed in design.)
6. **Roster fallback:** keep the public-count fallback with `rosterUnavailable: true`. This keeps the current behavior. (Confirmed in design.)
7. **Wrong-role status:** keep the backend convention: 401 for a non-ADMIN token, not 403. The Worker backs off for 60 s when a freshly issued token gets a 401. (Design decision 8.)
8. **Name shortening:** the backend returns the stored name or `null`. The Worker shortens it to first name plus last initial, with a `Curier #<id>` fallback. (Design decision 9.)
9. **Ordering and caching:** the roster is sorted by id ascending. `Cache-Control: no-store` is set on responses produced by the endpoint; the global missing-token 401 is exempt. (Design decisions 10, 11.)

## Open Questions
- None. All scope-level decisions are resolved above.
