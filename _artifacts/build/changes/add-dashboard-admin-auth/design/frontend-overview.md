# Frontend Overview

---

## Inventory

### Components

- **Courier panel (`watchCouriers` in `dashboard/src/couriers-view.js`)** — [modify]: lists every courier as a name plus "Disponibil"/"Indisponibil" and shows the available count. The online counter and the "conexiune neconfirmată" label are removed.
- **Comenzi LIVE delivery panel** — [reuse]: no UI change; only the Worker's auth source changes.

### Functional Units

- **`paint(feed)`** (mapper, inside `watchCouriers`) — [modify]: validates `{name, available}` items and renders the list and count.
- **`show`, `check`, `loading`, polling and the hidden-tab pause** (lifecycle) — [reuse]: unchanged.

---

## UX Challenges

**The panel's main number changes meaning**
- Why it matters: operators used to "Curieri online confirmați" will now see "Curieri disponibili", the number of couriers who marked themselves available in the app. That is not confirmed presence.
- Suggested resolution: show the existing subtitle "Disponibilitate declarată în aplicația GreenGO" in the roster state too, matching the count state.

**Longer list**
- Why it matters: unavailable couriers are now listed too.
- Suggested resolution: keep backend order (id). The existing `.fleet-ready`/`.fleet-paused` styles distinguish the two states. Scrolling is acceptable at current fleet size.

---

## Deep Dives

### Courier panel (`watchCouriers`)

> **Status:** [modify]
> **Renders in:** Comenzi LIVE page, "Curieri disponibili" panel (`.fleet-status`, `.fleet-stamp`)
> **Data source:** `GET /api/couriers` (interfaces.md › Worker HTTP), polled every 15 s

#### Changes from Current

- **[modify]** UI State `ready`/`empty` (roster feed):
  - Heading: "Curieri online confirmați" → **"Curieri disponibili"**.
  - Count: `[data-online-count]`, "Online și disponibili" and `[data-available-count]` (online and available) → a single `[data-available-count]` counting items with `available === true` (class `fleet-none` when 0), followed by the subtitle "Disponibilitate declarată în aplicația GreenGO".
  - List: `<li class="fleet-ready|fleet-paused">{name}<span>Disponibil|Indisponibil</span></li>` for every item, in feed order.
  - State: `ready` when the list is non-empty, `empty` for `couriers: []`.
- **[modify]** Validation: an item is valid when `typeof name === 'string'` and `typeof available === 'boolean'`. `online` is no longer read. Any other item shape throws, which leads to the `error` state.
- **[reuse]** These stay unchanged: UI State `count` (with or without `rosterUnavailable`), `loading`, `error`, the 45 s staleness deadline, 15 s polling, and `denied()` on 401/403/redirect.
- **[drop]** Element `[data-online-count]`, class `fleet-unknown`, the label "Disponibil · conexiune neconfirmată", and the online counters.
