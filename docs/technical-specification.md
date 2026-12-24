# Technical specification

| | |
| --- | --- |
| Application | ForecastBridge |
| Version | 1.0 |
| Readers | Developers, integration and operations teams |
| Goes with | [Functional specification](functional-specification.md), [Data dictionary](data-dictionary.md), [Interface guide](api.md) |

## 1. Overview

ForecastBridge is one Node.js process that serves the pages, applies the planning rules, stores data in a SQLite file and exchanges messages with other systems. It has no build step and no packages to install.

```mermaid
flowchart LR
  subgraph Browsers
    P[Staff pages]
    S[Supplier site]
  end
  subgraph Server[One Node.js process]
    H[HTTP, sessions, roles]
    K[Permissions and checks]
    E[Planning rules]
    D[(SQLite file)]
    W[Message delivery]
  end
  X[ERP or integration tool]
  P --> H
  S --> H
  X -->|API key| H
  H --> K --> E
  K --> D
  D --> W -->|signed messages| X
  H -.->|live updates| P
  H -.->|live updates| S
```

## 2. Technology

| Part | Choice | Reason |
| --- | --- | --- |
| Runtime | Node.js 22.16 or newer | One language for browser and server |
| Database | SQLite through `node:sqlite` | Nothing to install or run beside the application |
| Pages | Plain HTML, CSS and JavaScript | No build step, small to download |
| Live updates | Server-sent events | One direction is enough, and it reconnects by itself |
| Excel | ExcelJS 4.4.0, included in `web/vendor` | Runs in the browser. MIT licence, kept beside it |
| Tests | `node:test` | Part of Node.js |

`node:sqlite` is marked as experimental or as a release candidate in some Node.js versions. Run the tests before moving to a new major version.

## 3. Files

| File | Purpose |
| --- | --- |
| `app.json` | Product name, in one place |
| `web/engine.js` | All planning rules, import parsing and message formats. Contains no page code, and runs in the browser and on the server |
| `web/app.js`, `web/index.html` | Staff pages |
| `web/pages.js`, `web/page.html` | Sign-in, invitation, account, administration and supplier site |
| `web/app.css` | Styles, light and dark |
| `server/index.js` | Reads settings and starts the application or the demo |
| `server/server.js` | HTTP, security headers, sessions, administration, interface and live updates |
| `server/cockpit.js` | What each role may do, checks on input, what a supplier may see, and which changes become messages |
| `server/auth.js` | Passwords, sessions, invitation links, API keys and throttling |
| `server/store.js` | The only file that knows the database |
| `server/delivery.js` | Sends messages, in order, signed, with retries |
| `server/simulation.js` | Simulated company and partners |
| `tests/` | Automated checks |
| `Dockerfile` | Container image |

`web/index.html` can also run without the server. It then uses sample data in memory. The server marks its own pages through `/boot.js`.

## 4. How a change is made

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as server.js
  participant C as cockpit.js
  participant E as engine.js
  participant D as SQLite
  B->>S: POST /api/action
  S->>S: session, origin, size
  S->>C: act(user, action, arguments)
  C->>C: role, then rebuild each argument
  C->>E: run the rule in memory
  E-->>C: results and changed records
  C->>D: one transaction: records and messages
  C-->>B: results
  C-->>B: changes to every open page
```

- The rules are synchronous and one process does all writing. Two people can therefore never use the same balance.
- If saving fails, the memory is loaded again from the database and nothing has changed.
- Messages are saved in the same transaction as the change that caused them.
- Every change raises a version number. A page that missed one loads the whole state again.

## 5. Rules engine

`Engine(state, options)` works on a set of maps, one for each table. Reading functions return values. Actions return:

```js
{ ok: true, results: [{ ok: true, msg: '…' }], changes: [{ t: 'orders', id: '…', rec: { … } }] }
```

`rec` is `null` for a removed record. The current time and user are passed in, which makes the rules testable.

| Action | Function in the specification |
| --- | --- |
| `addSupplier`, `removeSupplier` | F-05 |
| `publish` | F-06 |
| `commit` | F-07, F-11 |
| `createPr` | F-08, F-10 |
| `changeOrder`, `deleteOrders` | F-09 |
| `updateSource` | F-10 |
| `importRows`, `saveMatching` | F-14 |
| `setErpNo` | F-15 |
| `saveSettings` | F-16 |

### Main calculations

```
open quantity       = present plan quantity − all requisitions for the order   (never below 0)
largest requisition = smaller of (open quantity) and (commitment − requisitions for this supplier)
green               = committed quantity ≥ present plan quantity and committed date ≤ planned end
reply date          = day sent + days to reply
```

Quantities and prices are rounded to three decimals. Dates are text in the form `YYYY-MM-DD`, without time zone.

## 6. HTTP interface for the pages

| Request | Who | Purpose |
| --- | --- | --- |
| `GET /`, `/login`, `/welcome`, `/account`, `/admin` | Depends on the page | Pages |
| `POST /api/login`, `/api/logout`, `/api/welcome`, `/api/password` | Everyone | Sign-in |
| `GET /api/me` | Signed in | Own account |
| `GET /api/state` | Staff | All planning data and allowed actions |
| `POST /api/action` | Staff, by role | Runs one action |
| `GET /api/supplier/forecasts` | Supplier | Own forecasts |
| `POST /api/supplier/commit` | Supplier | Commit to one forecast |
| `GET /api/events` | Signed in | Live updates. Suppliers are only told that something of theirs changed |
| `GET /api/admin`, `POST /api/admin/*`, `GET /api/admin/backup` | Administrator | People, keys, delivery, backup |
| `GET /healthz` | Everyone | Health check |

Errors come back as `{ "error": "…" }` with a fitting status: 400 input, 401 not signed in, 403 not allowed, 404 not found or not yours, 409 or 429 try later, 500 unexpected.

The interface for other systems is under `/api/v1`. See the [interface guide](api.md).

## 7. Messages to other systems

- Written to the `outbox` table with a rising sequence number.
- Collected with `GET /api/v1/messages`, or posted to `WEBHOOK_URL`, or both.
- Delivery keeps the order. A failure waits 5 seconds, doubling up to 10 minutes.
- A message can arrive twice. Receivers use `messageId` to ignore repeats.

For each forecast and commitment, Activity shows the same content in a neutral form and in the Ariba network format. ForecastBridge itself sends the neutral form.

## 8. Security

See [Security](security.md). In short: scrypt password hashes, hashed session tokens, strict cookies, an origin check on every change, a strict content policy, and roles checked on the server.

## 9. Limits and capacity

| Limit | Value |
| --- | --- |
| Running copies for each database | 1. The database is locked by the first |
| Request size | 20 MB |
| Rows in one import or interface call | 20,000 |
| Rows shown in one table | 1,000. Exports contain all |
| Activity held in memory and in the page | 5,000 and 2,000 latest. All stay in the database |

All planning data is held in memory and sent to staff browsers in full. No load test has been done. Test with your own volume before use, above all beyond several thousand open orders.

### Growing beyond one copy

Move `server/store.js` to PostgreSQL, and make `perform` in `server/cockpit.js` take a database lock and read current records before it runs a rule. Live updates then need a shared channel, such as PostgreSQL notifications.

## 10. Adding a function

1. Write the rule in `web/engine.js` and export it.
2. Add its argument check to `ARGS` and its roles to `CAN` in `server/cockpit.js`. Without both, the server refuses it.
3. Add the page in `web/app.js`.
4. Add tests, then update this document and the functional specification.
