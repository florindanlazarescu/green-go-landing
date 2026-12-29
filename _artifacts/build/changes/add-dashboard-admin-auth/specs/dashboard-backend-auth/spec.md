# Delta Spec: dashboard-backend-auth

Dashboard Worker (`dashboard/cloud/`). Provides the Admin JWT used by the delivery feed and by `dashboard-courier-roster`. Depends on `courier-roster-admin` for the roster endpoint, and on the existing backend `POST /api/users/login` and `POST /api/deliveries/search`.

## ADDED Requirements

### Requirement: Worker obtains an Admin JWT by logging in
The Worker SHALL obtain its backend token by sending `POST https://app.green-go.ro/api/users/login` with JSON `{"email": GREENGO_ADMIN_EMAIL, "password": GREENGO_ADMIN_PASSWORD}`.

It MUST accept the result only when all of the following hold:
- The response is `200 application/json`.
- `action` is `"authenticated"`.
- `token` is a non-empty JWT-shaped string.

It MUST NOT log or persist the password or the token, and MUST NOT return them in any Worker response.

#### Scenario: Successful login
- **GIVEN** both admin secrets are set, and the backend returns `{action:"authenticated",token:"<jwt>",userToken:{expires:<epoch-seconds>}}`
- **WHEN** a feed needs a token
- **THEN** the Worker uses `<jwt>` as `Authorization: Bearer <jwt>` for the backend call

#### Scenario: Login requires OTP or is rejected
- **GIVEN** the backend answers 401, or 200 with `action` other than `"authenticated"`
- **WHEN** the Worker logs in
- **THEN** no token is cached and the dependent feed reports "unavailable"

### Requirement: Admin credentials configuration
The dashboard feeds SHALL be enabled only when `GREENGO_ADMIN_EMAIL` and `GREENGO_ADMIN_PASSWORD` are both non-empty strings. The Worker MUST NOT read `GREENGO_DELIVERIES_TOKEN`, `GREENGO_COURIERS_TOKEN` or `GREENGO_COURIERS_PATH`.

#### Scenario: Credentials missing
- **GIVEN** `GREENGO_ADMIN_PASSWORD` is unset
- **WHEN** the dashboard loads Comenzi LIVE
- **THEN** no login request is sent, the deliveries feed is disabled, and the courier panel uses the public count without `rosterUnavailable`

#### Scenario: Legacy static token is ignored
- **GIVEN** only `GREENGO_DELIVERIES_TOKEN` is set
- **WHEN** the dashboard loads Comenzi LIVE
- **THEN** the deliveries feed is disabled, and that token is never sent to the backend

### Requirement: Token is cached in memory until near expiry
The Worker SHALL keep the JWT in Durable Object memory only, never in storage. It MUST reuse the JWT for all feeds until 5 minutes before its expiry. Expiry is taken from `userToken.expires` (epoch seconds) or the JWT `exp` claim, whichever is earlier. If neither is present, or the token expires within 5 minutes of issue, the login MUST be treated as failed. After that point it MUST log in again before the next backend call. Concurrent callers MUST share a single in-flight login.

#### Scenario: Reuse across feeds
- **GIVEN** a valid cached token that expires in 10 days
- **WHEN** the delivery feed and the courier feed both refresh
- **THEN** exactly one login request has been made and both calls use the cached token

#### Scenario: Near expiry
- **GIVEN** the cached token expires in 4 minutes
- **WHEN** a feed refreshes
- **THEN** the Worker logs in again before calling the feed endpoint

#### Scenario: Concurrent first use
- **GIVEN** no cached token
- **WHEN** both feeds request a token at the same time
- **THEN** exactly one login request is sent

### Requirement: Re-login once on 401
When a feed request made with a cached token answers 401, the Worker MUST discard the token, log in again, and retry that request once. A 401 on a token obtained by that login, or on any freshly issued token, MUST be treated as an authorization failure: the Worker MUST discard the token, MUST NOT log in again for at least 60 seconds (the same back-off as a failed login), and MUST report the feed as failed. A 403 MUST NOT trigger a login and MUST be treated as a feed failure.

#### Scenario: Token rotated server-side
- **GIVEN** the cached token is rejected with 401, and a fresh login succeeds
- **WHEN** the delivery feed refreshes
- **THEN** the Worker logs in once, retries once, and returns the deliveries

#### Scenario: Service account lost ADMIN role
- **GIVEN** login succeeds, but the backend answers 401 to the fresh token because the account is no longer ADMIN
- **WHEN** the courier panel polls every 15 s for 45 s
- **THEN** only one login request is sent in that window, and the panel falls back to the public count with `rosterUnavailable: true`

### Requirement: Login failure back-off
After a failed login (non-200, a non-authenticated action, an invalid body, a network error or a timeout), the Worker MUST NOT attempt another login for at least 60 seconds. Feeds that need a token during that window MUST fail fast without calling the backend with a token. Each login request MUST time out after 5 s and use `redirect: "manual"` and `cache: "no-store"`.

#### Scenario: Wrong password
- **GIVEN** the login answers 401
- **WHEN** the dashboard polls the courier panel every 15 s for 45 s
- **THEN** only one login request is sent in that window, and the panel shows the public-count fallback

## MODIFIED Requirements

### Requirement: Delivery feed authenticates with the Admin JWT
The delivery feed SHALL call `POST https://app.green-go.ro/api/deliveries/search` with the existing body, headers and validation, sending `Authorization: Bearer <admin JWT>` from the login cache. `deliveriesEnabled(env)` MUST return true only when the admin credentials are configured. Upstream failures MUST still be reported as "unavailable", never as an empty list.

#### Scenario: Deliveries fetched with login token
- **GIVEN** admin credentials are configured and login succeeds
- **WHEN** the delivery feed refreshes
- **THEN** the search request carries `Authorization: Bearer <admin JWT>` and the normalized deliveries are returned
