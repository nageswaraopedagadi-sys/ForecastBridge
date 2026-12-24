# Functional specification

| | |
| --- | --- |
| Application | ForecastBridge |
| Version | 1.0 |
| Readers | Planners, buyers, supplier managers, testers and project leads |
| Goes with | [Technical specification](technical-specification.md), [User guide](user-guide.md) |

## 1. Purpose

ForecastBridge lets a company share planned demand with its suppliers, collect what each supplier can commit to, and turn those commitments into purchase requisitions. It works beside any ERP system. The ERP stays the place where planned orders are created and purchase orders are placed.

### Problems it addresses

- Planners send forecasts by email and spreadsheet and lose track of who answered.
- Changes to the plan do not reach suppliers who already have the old numbers.
- Requisitions are raised for quantities no supplier confirmed.
- Several suppliers together can be given more than the plan needs.

### In scope

Selecting planned orders, assigning suppliers, sending and changing forecasts, supplier commitments, comparing commitments with the plan, full and partial requisitions, source list and price records, order history, import and export, sign-ins and roles, and an interface for other systems.

### Out of scope

Running material planning, creating purchase orders, goods receipt, invoicing, and sending email. Source list and price records are kept in ForecastBridge and can be exported. They are not written back to the ERP automatically.

## 2. Who uses it

| Role | What they do |
| --- | --- |
| Planner | Selects orders, assigns suppliers, sends forecasts, changes or deletes orders, imports data, creates requisitions |
| Buyer | Creates requisitions, maintains the source list, records ERP numbers |
| Supplier | Sees only their own forecasts and answers with quantity, date and price |
| Viewer | Looks but changes nothing |
| Administrator | Everything staff can do, plus settings, people, connections, backup and the security log |

### Permissions

| Action | Administrator | Planner | Buyer | Viewer | Supplier |
| --- | :-: | :-: | :-: | :-: | :-: |
| See all planning data | Yes | Yes | Yes | Yes | No |
| Add or remove a supplier on an order | Yes | Yes | No | No | No |
| Publish a forecast | Yes | Yes | No | No | No |
| Change or delete a planned order | Yes | Yes | No | No | No |
| Import data, save column matching | Yes | Yes | No | No | No |
| Create requisitions | Yes | Yes | Yes | No | No |
| Update the source list | Yes | Yes | Yes | No | No |
| Record the ERP number | Yes | Yes | Yes | No | No |
| Commit to a forecast | No | No | No | No | Own only |
| Change settings | Yes | No | No | No | No |
| Manage people and connections | Yes | No | No | No | No |

A planner can enter commitments for a supplier through the import.

## 3. The process

```mermaid
flowchart TD
  A[Planned orders arrive from the ERP] --> B[Planner selects orders]
  B --> C[Add up to three suppliers]
  C --> D[Publish the forecast]
  D --> E[Supplier commits quantity, date and price]
  E --> F{Meets the plan?}
  F -->|Quantity and date met| G[Green]
  F -->|Short or late| H[Yellow]
  G --> I[Create full or partial requisition]
  H --> I
  I --> J[ERP creates it and returns its number]
  K[Plan changes] --> L[Line shows Changed since sent]
  L --> D
```

### Status of a supplier line

```mermaid
stateDiagram-v2
  [*] --> Assigned: supplier added
  Assigned --> [*]: supplier removed
  Assigned --> Sent: forecast published
  Sent --> Committed: supplier answers
  Committed --> Committed: supplier updates the answer
  Committed --> Sent: changed forecast published
```

### Status of a planned order

| Status | Meaning |
| --- | --- |
| Active | Quantity is still open |
| Completed | The whole quantity is on requisitions |
| Deleted | Cancelled after a supplier was told or a requisition existed. Kept in History |

## 4. Functions

### 4.1 Overview (F-01)

Shows how many open planned orders have commitments that meet both quantity and date, and counts of lines not sent, waiting, short or late, changed since sent, and ready for requisition. Each count opens the matching lines. It also shows orders by required month, what needs attention, and how each supplier responds.

### 4.2 Selecting orders (F-02)

- Plant is mandatory, with at least one more field: supplier, material, planner, project or project element.
- Fields accept several values separated by commas, ranges such as `10..20`, and patterns such as `PMP*`.
- A list helps to choose values.

### 4.3 Workbench (F-03)

- One line for each planned order and supplier. Parents come first, followed by their components.
- An order is a master parent (nothing above it), a parent (has components) or a child.
- The pegged requirement traces a component up to the order that needs it.
- Links open the order, the material, the requisition, and the stock and requirements list.
- Lines can be filtered, searched and sorted. Column layouts can be saved in the browser.
- Completed orders stay in view until the person chooses Refresh. Then they move to History.

### 4.4 Traffic light (F-04)

| Light | Rule |
| --- | --- |
| None | The supplier has not committed |
| Green | Committed quantity is at least the present plan quantity, **and** the committed date is on or before the planned end date |
| Yellow | Quantity is short, or the date is late, or both. A full quantity on a late date is yellow |

The light shows by how much a commitment is short or how many days it is late.

### 4.5 Assigning suppliers (F-05)

- At most three suppliers for each planned order.
- A supplier must be set up for the plant and have a connection ID.
- A supplier can be removed only while no forecast has been sent and no requisition exists.

### 4.6 Publishing (F-06)

- Sends quantity, start date and end date, and sets a date to reply by. The default is five days.
- Publishing again is possible only when the plan has changed. It clears the earlier commitment and asks for a new one.
- A line is marked "Changed since sent" when quantity or dates differ from what the supplier was told, and "Overdue" when the reply date has passed.

### 4.7 Supplier commitment (F-07)

- The supplier gives quantity, date and unit price, and can add a note.
- Quantity can be zero. Price must be above zero unless the quantity is zero.
- A commitment can be updated while the order is active. It cannot go below what is already on requisitions.
- Suppliers never see other suppliers, their offers or internal data.

### 4.8 Requisitions (F-08)

- A requisition needs a commitment from that supplier. Without one, nothing can be created.
- **Full** uses all that is still open for that supplier. **Partial** asks for a quantity.
- The most that can be created is the smaller of what is still open on the order and what is left of that supplier's commitment. The total over all suppliers can therefore never exceed the plan.
- Components are converted before their parent. When both are selected, components go first.
- A finished product on a planning bill of material cannot be converted.
- The delivery date and price come from the commitment.
- The order becomes Completed when nothing is open.
- **Suggested split** proposes quantities over several suppliers: on-time offers first, then the lowest price.

### 4.9 Changing and deleting orders (F-09)

- Quantity and dates of an active order can change. The quantity cannot go below what is on requisitions.
- Deleting an order tells every supplier who had the forecast that the quantity is zero.
- An order that no supplier has seen and that has no requisition is removed completely.

### 4.10 Source list (F-10)

Creating a requisition adds a source list record for the material, plant and supplier, valid from today to 31 December 9999, unless a valid one exists. Records can also be added by hand.

### 4.11 Supplier prices (F-11)

A commitment above zero creates or updates the price record for material, supplier and plant. A new price starts a new validity period and ends the earlier one the day before. The same price changes nothing.

### 4.12 Planning exceptions (F-12)

Worked out from dates: end date in the past, start date in the past with nothing sent, bring forward when the order ends after it is required, and could move out when it ends more than 14 days before.

### 4.13 History and activity (F-13)

History lists completed and deleted orders. Activity lists every action with time and person, and shows the message that belongs to each forecast and commitment.

### 4.14 Import and export (F-14)

- Imports planned orders, suppliers, commitments and ERP requisition numbers from Excel, CSV or pasted rows.
- Any column headings can be matched to fields, and the matching saved for next time.
- A full extract can close orders that are missing from it. The person sees how many before confirming.
- Every table exports to Excel or a text file, with the columns and filters on screen.

### 4.15 Requisition hand-off (F-15)

Requisitions without an ERP number are listed. The number is entered by hand, imported, or sent by the ERP through the interface.

### 4.16 Settings (F-16)

Days to reply, default purchasing group, price currency, and which item types count as finished products.

### 4.17 People and connections (F-17)

An administrator invites people with a link that works once, changes staff roles, turns accounts off, and creates keys for other systems. The page also shows message delivery, a database download and the security log.

## 5. Data that is exchanged

| Direction | Content |
| --- | --- |
| From the ERP | Planned orders with materials and project data, suppliers, requisition numbers |
| To the ERP | Requisitions |
| To the supplier or their network | New, changed and cancelled forecasts |
| From the supplier or their network | Commitments |

Details are in the [interface guide](api.md).

## 6. Rules in one place

| No. | Rule |
| --- | --- |
| R1 | Green needs both quantity and date |
| R2 | No requisition without a commitment |
| R3 | Requisitions for an order never exceed its present plan quantity |
| R4 | Requisitions for a supplier never exceed that supplier's commitment |
| R5 | At most three suppliers for each order |
| R6 | Components before parents |
| R7 | A finished product on a planning bill of material is never converted |
| R8 | A plan change after sending needs a new forecast and a new commitment |
| R9 | Deleting an order that was sent tells the supplier zero |
| R10 | A supplier sees only their own lines |

## 7. Limits of this version

- One quantity and one date for each supplier and order.
- One price currency for the whole installation.
- One purchasing organization for each plant, with the same code as the plant.
- One ERP for each installation, because order and material numbers can repeat between systems.
- No reminder emails. Overdue replies show on screen.
- No approval step before a requisition or a price change.

## 8. Terms

| Term | Meaning |
| --- | --- |
| Planned order | A proposal from material planning to make or buy something |
| Present plan quantity | The quantity as it stands today. The planning quantity is the first one received |
| Commitment | What a supplier says they will deliver, when and at what price |
| Requisition | A request to buy, which the ERP turns into a purchase order |
| Pegging | The link from a component to the order that needs it |
| Source list | The suppliers approved for a material at a plant, with dates |
| Project element | Part of a project that an order belongs to, also called a WBS element |
