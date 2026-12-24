# Data dictionary

Planning records are stored as JSON in the table `records`, with columns `t` (table name), `id` and `body`. Dates are `YYYY-MM-DD`. Moments are ISO 8601 in UTC.

```mermaid
erDiagram
  ORDERS ||--o{ LINKS : "is offered through"
  SUPPLIERS ||--o{ LINKS : receives
  ORDERS ||--o{ PRS : "is bought with"
  SUPPLIERS ||--o{ PRS : supplies
  MATERIALS ||--o{ ORDERS : "is planned in"
  WBS ||--o{ ORDERS : contains
  ORDERS |o--o{ ORDERS : "is parent of"
  MATERIALS ||--o{ SOURCES : "is sourced by"
  MATERIALS ||--o{ INFOS : "is priced in"
```

## orders: planned orders

| Field | Meaning |
| --- | --- |
| `id` | Planned order number |
| `material`, `plant` | What and where |
| `project`, `wbs`, `mrp` | Project, project element, planner |
| `planQty` | Planning quantity: the first quantity received |
| `qty` | Present plan quantity |
| `start`, `end`, `req` | Planned start, planned end, required date |
| `bom` | 1 for an actual bill of material, 3 for a planning one |
| `parent` | Order that needs this one, or empty |
| `status`, `statusAt` | Active, Completed or Deleted, and since when |

## links: a supplier on an order

Key: order and supplier, joined with `~`.

| Field | Meaning |
| --- | --- |
| `order`, `supplier`, `pos` | Which order and supplier, and their place |
| `status` | Empty, Sent or Committed |
| `sentQty`, `sentStart`, `sentEnd`, `sentAt` | What the supplier was last told, and when |
| `dueAt` | Reply date |
| `cQty`, `cDate`, `cPrice`, `cAt`, `note` | Commitment, when it came, and the supplier's note |

## prs: requisitions

| Field | Meaning |
| --- | --- |
| `id` | Requisition number, counted from 10000001 |
| `order`, `supplier`, `material`, `plant` | What it is for |
| `qty`, `uom`, `date`, `price` | Quantity, unit, delivery date, unit price |
| `pgrp`, `porg` | Purchasing group and organization |
| `erpNo` | Number in the ERP, empty until known |
| `createdAt`, `by` | When and who |

## Other planning tables

| Table | Key | Fields |
| --- | --- | --- |
| `suppliers` | Supplier ID | `name`, `anid` (connection ID), `plants` |
| `materials` | Material | `desc`, `type`, `uom`, `pgrp`, `stock` by plant |
| `wbs` | Project element | `project`, `desc` |
| `sources` | Material, plant, supplier, date | `from`, `to`, `seq`, `porg`, `createdAt`, `by` |
| `infos` | Material, supplier, plant | `porg`, `conds`: a list of `from`, `to`, `price`, `order` |
| `events` | Time and counter | `at`, `type`, `by`, `text`, and what it was about |
| `settings` | `main` | `respDays`, `defaultPgrp`, `currency`, `finished`, `maps` (saved column matching) |

IDs that are part of a joined key cannot contain `|` or `~`.

## System tables

| Table | Holds |
| --- | --- |
| `users` | Name, email, role, supplier, password hash, active or not, last sign-in |
| `sessions` | Hash of the session token, user, end |
| `links` | Hash of the invitation token, user, end. Not the planning table of the same name, which lives inside `records` |
| `apikeys` | Name, hash, created, last used |
| `outbox` | Messages in order, with delivery time, tries and last error |
| `security` | Security log |
| `meta` | Marks a database that holds simulated data |

## Field names in the interface

| Interface | Stored as |
| --- | --- |
| `plannedOrder` | `orders.id` |
| `quantity` | `qty` |
| `startDate`, `endDate`, `requiredDate` | `start`, `end`, `req` |
| `projectElement`, `planner` | `wbs`, `mrp` |
| `connectionId` | `anid` |
| `committedDate`, `unitPrice` | `cDate`, `cPrice` |
| `erpNumber` | `erpNo` |
