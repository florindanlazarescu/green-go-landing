# Delta Spec: courier-roster-admin

Backend (`/Users/danlazarescu/green_delivery/delivery`). Consumed by `dashboard-courier-roster` and authenticated through `dashboard-backend-auth`.

## ADDED Requirements

### Requirement: Admin-only courier roster endpoint
The backend SHALL expose `GET /api/admin/couriers`, which returns every user with role COURIER. The response MUST be `200 application/json` with this body:

```
{"asOf":"<ISO-8601 UTC instant>","couriers":[{"id":<positive int>,"name":"<string>","available":<boolean>}]}
```

`asOf` MUST be the server time at which the roster was read. `available` MUST reflect `end_user.available`. Courier ids MUST be unique, and the list MUST be sorted by `id` ascending. The list MUST be complete, with no pagination or cursor.

#### Scenario: Admin reads the roster
- **GIVEN** couriers 41 "Daria" (available), 42 "Victor" (unavailable) and 43 "Mihai" (available) exist
- **WHEN** a request with a valid ADMIN JWT calls `GET /api/admin/couriers`
- **THEN** the response is 200 with `asOf` set to the current UTC instant
- **AND** `couriers` contains exactly `{id:41,name:"Daria",available:true}`, `{id:42,name:"Victor",available:false}` and `{id:43,name:"Mihai",available:true}`

#### Scenario: No couriers exist
- **GIVEN** no user has role COURIER
- **WHEN** an ADMIN calls `GET /api/admin/couriers`
- **THEN** the response is 200 with `couriers: []` and a current `asOf`

### Requirement: Roster access is restricted to ADMIN
The endpoint MUST answer 401 when the bearer token is missing, malformed, expired or signed with another key, or when the token is valid but its role is not ADMIN. This follows the existing backend convention, where `JWTService.verifyToken` raises `UnauthorizedException` for a role mismatch. It MUST NOT return any courier data in any of these cases.

#### Scenario: Missing token
- **GIVEN** a request without an `Authorization` header
- **WHEN** it calls `GET /api/admin/couriers`
- **THEN** the response is 401 and the body contains no courier data

#### Scenario: Non-admin role
- **GIVEN** a valid JWT for a user with role COURIER, MERCHANT or CLIENT
- **WHEN** it calls `GET /api/admin/couriers`
- **THEN** the response is 401 and the body contains no courier data

#### Scenario: Expired token
- **GIVEN** an ADMIN JWT whose `exp` is in the past
- **WHEN** it calls `GET /api/admin/couriers`
- **THEN** the response is 401

### Requirement: Roster exposes only minimal fields
Each courier entry MUST contain only `id`, `name` and `available`. It MUST NOT contain email, phone, address, location, tariff or token fields. `name` MUST be the stored `end_user.name`, or `null` when none is stored. The Worker shortens names for display (see `dashboard-courier-roster`).

#### Scenario: Name passed through
- **GIVEN** courier 42 has name "Victor Ionescu Pop" and courier 50 has no name
- **WHEN** an ADMIN reads the roster
- **THEN** the entries are `{id:42,name:"Victor Ionescu Pop",...}` and `{id:50,name:null,...}`

#### Scenario: No private fields
- **GIVEN** a courier with email, phone and address stored
- **WHEN** an ADMIN reads the roster
- **THEN** the entry JSON has exactly the keys `id`, `name` and `available`

### Requirement: Roster responses are not cacheable
Every response produced by the `GET /api/admin/couriers` endpoint logic MUST carry `Cache-Control: no-store`. This covers 200 and the 401 answers for an invalid, expired or non-ADMIN token. A 401 raised by the server's global handler before the endpoint runs (no `Authorization` header) is exempt, because it contains no courier data. The endpoint MUST tolerate being polled every 10–15 s by a single client.

#### Scenario: No-store header
- **GIVEN** an ADMIN request
- **WHEN** the roster is returned
- **THEN** the response header `Cache-Control` equals `no-store`

#### Scenario: No-store on rejected token
- **GIVEN** a request with an expired or non-ADMIN bearer token
- **WHEN** it calls `GET /api/admin/couriers`
- **THEN** the response is 401 with `Cache-Control: no-store`

### Requirement: Public available-couriers count is unchanged
`GET /api/users/available-couriers` MUST remain unauthenticated. It MUST keep returning a JSON integer equal to the number of COURIER users with `available = true`.

#### Scenario: Guest checkout still reads the count
- **GIVEN** two couriers are available
- **WHEN** an unauthenticated client calls `GET /api/users/available-couriers`
- **THEN** the response is 200 with body `2`
