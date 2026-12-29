# Delta Spec: dashboard-courier-roster

Dashboard Worker (`dashboard/cloud/couriers.mjs`) and UI (`dashboard/src/couriers-view.js`). Consumes `courier-roster-admin` using the token from `dashboard-backend-auth`.

## MODIFIED Requirements

### Requirement: Worker reads the admin courier roster
The courier feed SHALL call `GET https://app.green-go.ro/api/admin/couriers`, a fixed path that is no longer configurable, with the Admin JWT.

It MUST accept the payload only when all of the following hold:
- `asOf` is a valid instant less than 45 s old and no more than 5 s in the future.
- `couriers` is an array, `cursor` is absent and `complete` is not `false`.
- Every item has a unique positive safe-integer `id`, a boolean `available`, and a `name` that is a string or `null`.

It MUST forward only `{name, available}` for every courier, both available and unavailable, in backend order (id ascending). Any other field, including a legacy `online`, MUST be ignored and not forwarded.

Before forwarding, the Worker MUST shorten each name:
- Trim the name and collapse internal whitespace.
- If the name has one word, use it as is.
- If it has several words, use the first word plus the uppercase first letter of the last word followed by `.`.
- If the result is empty, longer than 100 characters, or contains `@`, `<`, `>`, control characters or five consecutive digits, use `Curier #<id>`.

#### Scenario: Roster forwarded
- **GIVEN** the backend returns `{asOf:<now>,couriers:[{id:41,name:"Daria",available:true},{id:42,name:"Victor  Ionescu Pop",available:false},{id:43,name:"Mihai",available:true}]}`
- **WHEN** the dashboard reads `/api/couriers`
- **THEN** the Worker returns `{asOf, couriers:[{name:"Daria",available:true},{name:"Victor P.",available:false},{name:"Mihai",available:true}]}`

#### Scenario: Missing or unsafe name
- **GIVEN** courier 50 has name `null`, and courier 51 has name "ana@example.com"
- **WHEN** the Worker parses the roster
- **THEN** the forwarded names are "Curier #50" and "Curier #51"

#### Scenario: Private fields dropped
- **GIVEN** a roster item that also carries `email`, `phone` and `online`
- **WHEN** the Worker parses it
- **THEN** the forwarded item has exactly the keys `name` and `available`

#### Scenario: Invalid roster
- **GIVEN** a roster with a duplicate id, a stale `asOf`, a non-boolean `available`, or a `name` that is neither a string nor `null`
- **WHEN** the Worker parses it
- **THEN** the roster is rejected and the public-count fallback is used

### Requirement: Public count fallback
When the admin credentials are configured but the roster cannot be obtained, the Worker SHALL return `{asOf, available:<int>, rosterUnavailable:true}` read from the public `GET /api/users/available-couriers`. This covers login failure or back-off, 401 after a retry or on a fresh token, 403, timeout, a non-JSON response and an invalid payload. When credentials are not configured, the Worker SHALL return the public count without `rosterUnavailable`. The feed cache MUST remain at most 10 s and MUST NOT outlive the roster's 45 s validity.

#### Scenario: Roster rejected
- **GIVEN** the roster endpoint answers 401 to a freshly issued token
- **WHEN** the dashboard reads `/api/couriers`
- **THEN** the response is the public count with `rosterUnavailable: true`

### Requirement: Courier panel shows names and availability
The "Curieri disponibili" panel SHALL list every courier by name, labeled "Disponibil" or "Indisponibil", and show the number of available couriers in `[data-available-count]`. It MUST NOT render an online count (`[data-online-count]`) or a "conexiune neconfirmată" label. It MUST reject (as an error state) a courier with a non-string name or a non-boolean `available`. The count-only and error states, the 15 s polling and the hidden-tab pause remain unchanged.

#### Scenario: Roster rendered
- **GIVEN** the feed returns Daria (available), Victor (unavailable) and Mihai (available)
- **WHEN** the panel paints
- **THEN** it lists all three names with their labels, `[data-available-count]` shows 2, and no `[data-online-count]` element exists

#### Scenario: Empty roster
- **GIVEN** the feed returns `couriers: []`
- **WHEN** the panel paints
- **THEN** the panel enters the `empty` state with an available count of 0
