# Behavior

Token lifecycle in `BackendAuth`, the authorized-request retry rule, roster parsing, and the backend roster read.

---

## Flows

### Token Acquisition (`BackendAuth` internal `token()`)

> **Triggered by:** `authorizedFetch` needing a token

State held per `BackendAuth` instance (Durable Object memory only):
- `jwt` — `string | null`
- `refreshAt` — ms epoch
- `pending` — `Promise<string|null> | null`
- `blockedUntil` — ms epoch, initially 0

1. If `!adminEnabled(env)`, return `null` and send no request.
2. If `jwt` is set and `now() < refreshAt`, return `jwt`.
3. If `pending` is set, return `pending` (single flight shared by concurrent callers).
4. If `now() < blockedUntil`, return `null` (back-off; no request).
5. Set `jwt = null`, then start `pending = login()`:
   1. Call `fetch('https://app.green-go.ro/api/users/login', {method:'POST', headers:{Accept:'application/json','Content-Type':'application/json'}, body: JSON.stringify({email, password}), redirect:'manual', cache:'no-store', signal: AbortSignal.timeout(5000)})`.
   2. Accept the response only if all of the following hold, otherwise treat it as a failure:
      - `status === 200`
      - `content-type` is JSON
      - `body.action === 'authenticated'`
      - `body.token` matches `^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$`
   3. Compute `expiresAt` with **Token Expiry**. If it is `null` or `≤ now() + 5 min`, treat it as a failure.
   4. On success, set `jwt = body.token` and `refreshAt = expiresAt − 5 min`, and resolve to `jwt`.
   5. On any failure (status, body, network, timeout), set `blockedUntil = now() + 60 s`, cancel any unread body, and resolve to `null`. Never log the body, the token or the password.
   6. Finally, set `pending = null`.

### Authorized Request (`authorizedFetch(url, init)`)

> **Triggered by:** `CourierFeed` roster read, `DeliveryFeed.load()`

1. Record `hadCached = (jwt != null && now() < refreshAt)`, then `t = await token()`. If `t` is `null`, return `null`.
2. `res = await fetch(url, init + header Authorization: Bearer t)`.
3. If `res.status !== 401`, return `res`. The caller validates status, content type and body as today.
4. On a 401, cancel the body. If `jwt === t`, set `jwt = null`; a token that a concurrent caller already replaced is never cleared.
5. If `!hadCached`, so `t` was just issued (this call made or awaited the login), apply the **fresh-token 401** rule: set `blockedUntil = now() + 60 s` and return `null`.
6. Otherwise the cached token was stale: `t2 = await token()`. If `t2` is `null`, return `null`.
7. `res2 = await fetch(url, init + Bearer t2)`. If `res2.status === 401`, cancel the body, clear `jwt` if it equals `t2`, set `blockedUntil = now() + 60 s`, and return `null`. Otherwise return `res2`. There is at most one retry per call.

A 403, or any status other than 401, is returned to the caller unchanged and never triggers a login.

### Courier Feed Read (`CourierFeed.read()` → `readBackend`)

> **Triggered by:** `GET /api/couriers` (Worker cache miss)

1. If `adminEnabled(env)`:
   1. `res = await auth.authorizedFetch(backend + '/api/admin/couriers', {method:'GET', headers:{Accept:'application/json','Cache-Control':'no-cache'}, redirect:'manual', cache:'no-store', signal: AbortSignal.timeout(4500)})`. A rejection is caught and treated as `null`.
   2. If `res` is a `200` JSON response, `feed = parseRoster(await res.json())`. Otherwise cancel any body and set `feed = null`.
   3. If `feed` is set, return it.
2. Read the public count `GET /api/users/available-couriers` (existing `getJSON`, no auth). If it is not a safe non-negative integer, return `null`.
3. Return `{asOf: now ISO, available, ...(adminEnabled(env) ? {rosterUnavailable:true} : {})}`.
4. Caching is unchanged: `until = min(now + 10 s, asOf + 45 s)` on success, `now + 3 s` on `null`.

### Backend Roster Read (`UserService.getCourierRoster`)

> **Triggered by:** `getCourierRosterEndpoint` after AdminBearer succeeds

1. `asOf <- Clock.instant`.
2. `couriers <- persistence.getCouriers` (existing query on `userRole = COURIER`).
3. Map each courier to `CourierRosterEntry(u.id, u.name, u.available)`, passing the stored value through. A missing name becomes `None` and serializes as `null`. Sort by `id` ascending.
4. Return `CourierRosterResponse(asOf, entries)`. The endpoint definition adds `Cache-Control: no-store` with fixed headers on `.out` and on the security `.errorOut`.

---

## Shared Algorithms

**Token Expiry**

Used by: Token Acquisition

```
fromBody  = isSafeInteger(body.userToken?.expires) && expires > 0 ? expires * 1000 : null
fromJwt   = exp from JSON.parse(base64url-decode(token.split('.')[1]));
            exp * 1000 if it is a safe integer > 0, otherwise null (decode or parse errors → null)
expiresAt = the smaller of the non-null values; null if both are null
```

**`parseRoster(data)`** (in `couriers.mjs`; replaces `roster()`)

Used by: Courier Feed Read

```
null unless Array.isArray(data?.couriers) && data.cursor == null && data.complete !== false
null unless typeof data.asOf === 'string', it parses, and -5 s < now - asOf < 45 s
for item of data.couriers (backend order kept):
  null unless isSafeInteger(item?.id) && item.id > 0 && !seen.has(item.id)
           && typeof item.available === 'boolean'
           && (item.name === null || typeof item.name === 'string')
  seen.add(item.id)
  push { name: displayName(item.id, item.name), available: item.available }
return { asOf: new Date(asOf).toISOString(), couriers }
```

All other item fields (for example `online`, `email` or `phone`) are ignored and never forwarded.

**`displayName(id, name)`** (exported from `couriers.mjs`)

Used by: parseRoster; unit-tested directly

```
s     = (name ?? '').trim().replace(/\s+/gu, ' ')
words = s ? s.split(' ') : []
out   = words.length === 0 ? ''
      : words.length === 1 ? words[0]
      : words[0] + ' ' + Array.from(words.at(-1))[0].toUpperCase() + '.'
if out === '' || out.length > 100 || /[@<>\p{Cc}\p{Cf}]|\d{5}/u.test(out) → 'Curier #' + id
return out
```

Examples: "Victor  Ionescu Pop" → "Victor P."; `null` → "Curier #50"; "ana@example.com" → "Curier #51".

---

## Edge Cases

**Both feeds hit a stale token at the same time**
- What happens: both get a 401. Each clears `jwt` only if it still equals the token it used, so a token another caller just obtained is kept. Both call `token()`, which runs a single shared login. Each retries once.
- Why: the clear-if-equal rule and the shared `pending` promise prevent duplicate logins and lost tokens.

**Login returns a token with neither a JWT `exp` nor `userToken.expires`**
- What happens: treated as a login failure, so the 60 s back-off applies.
- Why: fail closed. The Worker never caches a token it cannot expire.

**Token lifetime of 5 minutes or less (misconfigured `JWT_TTL`)**
- What happens: treated as a login failure (step 5.3), so the Worker backs off instead of logging in on every request.

**Password contains `"`, `\` or non-ASCII characters**
- What happens: the password is sent intact because the body is built with `JSON.stringify`.

**Durable Object evicted or redeployed**
- What happens: the in-memory token is lost and the next read logs in again (one login for both feeds).

**Credentials absent**
- What happens: `adminEnabled` is false, so no login is attempted. Deliveries return `{configured:false}` and couriers return the count without `rosterUnavailable`.

**Legacy secrets still present after deploy**
- What happens: they are ignored, because no code reads them.

**Backend not yet deployed (404 on `/api/admin/couriers`)**
- What happens: `authorizedFetch` returns the 404 response, the roster is rejected, and the count fallback with `rosterUnavailable:true` is shown. No re-login happens.

**Backend clock ahead of or behind the Worker clock**
- What happens: the roster is accepted while `-5 s < age < 45 s`, the existing tolerance. A larger skew triggers the count fallback.

**Service account demoted while a cached token is still valid**
- What happens: the backend checks only the role claim inside the JWT, so the cached token keeps working until it expires. The runbook documents immediate revocation: rotate the JWT signing secret on the backend.
