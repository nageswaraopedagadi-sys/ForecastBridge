# Connect an ERP

Any system that can send JSON over HTTPS can connect: SAP, Oracle, Dynamics, Infor or your own. An integration tool can sit in between. If nothing can connect yet, use the Excel and CSV import instead.

On the Admin page, create an API key and send it with every request:

```
Authorization: Bearer YOUR-KEY
Content-Type: application/json
```

## Send data in

| Request | Body |
| --- | --- |
| `POST /api/v1/planned-orders` | `{ "plannedOrders": [ ... ] }` |
| `POST /api/v1/suppliers` | `{ "suppliers": [ ... ] }` |
| `POST /api/v1/commitments` | `{ "commitments": [ ... ] }`, when suppliers answer in another network |
| `POST /api/v1/requisition-numbers` | `{ "requisitions": [ ... ] }` |

Each answer says how many rows were accepted, how many were rejected, and why. Sending the same row again updates it. At most 20,000 rows fit in one request.

A planned order:

```json
{ "plannedOrder": "820001", "material": "MOT-055", "description": "Motor, 55 kW", "unit": "EA", "plant": "1000",
  "project": "P-2705", "projectElement": "P-2705.01", "quantity": 4,
  "startDate": "2027-03-01", "endDate": "2027-04-02", "requiredDate": "2027-04-05",
  "parentOrder": "", "bomType": "production", "purchasingGroup": "120" }
```

`bomType` is `production` or `planning`. Optional fields: `itemType`, `planner`, `projectElementDescription`, `stock`. Add `"fullExtract": true` beside `plannedOrders` only when the list holds every open order for the plants in it. Open orders of those plants that are missing are then closed as deleted, and their suppliers are told.

A supplier: `{ "supplier": "200110", "name": "Bellwood Drives", "connectionId": "EDI-200110", "plants": ["1000", "2000"] }`

A commitment: `{ "plannedOrder": "820001", "supplier": "200110", "quantity": 4, "committedDate": "2027-04-01", "unitPrice": 2650, "note": "" }`

A requisition number: `{ "requisition": "10000008", "erpNumber": "4500508" }`

## Get data out

- `GET /api/v1/requisitions?status=open` lists requisitions that have no ERP number yet. Create them in the ERP, then send the numbers back.
- `GET /api/v1/messages?after=0` lists messages in order, 500 at a time. Remember the last `sequence` and ask for what follows it.

Message types: `forecast.created`, `forecast.changed`, `forecast.cancelled`, `commitment.received`, `requisition.created`.

## Have messages sent to you

Set `WEBHOOK_URL` and `WEBHOOK_SECRET`. Each message is posted in order, and the next one waits until yours answers with a 2xx status. Failed deliveries are tried again, up to ten minutes apart. The same message can arrive twice, so ignore a `messageId` you have already handled.

Check the signature before you trust a message. `X-ForecastBridge-Signature` is `sha256=` followed by the HMAC-SHA256, in hex, of the `X-ForecastBridge-Timestamp` value, a full stop, and the raw body. Refuse timestamps older than a few minutes.
