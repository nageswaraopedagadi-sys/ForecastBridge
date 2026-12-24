# Testing

Run every automated check with:

```
npm test
```

Version 1.0 has 41 checks: 28 for the planning rules and 13 for the server.

## What the checks cover

| Rule or function | Check |
| --- | --- |
| Selection (F-02) | Mandatory plant and one more field. Lists, ranges and patterns |
| Traffic light (R1) | Green, short, late, and full quantity on a late date |
| No commitment, no requisition (R2) | Before sending, and while waiting |
| Never above the plan or the commitment (R3, R4) | Full, partial, several suppliers, and eight requests at the same moment |
| Suppliers for each order (R5) | At most three, no duplicates, connected suppliers only |
| Components first (R6) | Alone and in one batch |
| Planning bill of material (R7) | A finished product is refused |
| Changes after sending (R8) | Sending again only after a change |
| Deletion (R9) | Zero to suppliers who were told, history only for those |
| Supplier separation (R10) | Offers, notes and names of others never appear. Staff data is refused |
| Prices and source list (F-10, F-11) | New period at a new price, nothing at the same price |
| Import (F-14) | Unknown headings, dates, numbers, missing orders, bad rows |
| Sign-in and roles | Every page and action by role, one-time links, throttling, ended sessions |
| Messages | Order, signature, failure and retry |
| Data safety | Failed save, restart, second copy refused, backup opens |

## Acceptance test by hand

Start with `npm run demo:reset`.

| No. | Do this | Expect |
| --- | --- | --- |
| 1 | Sign in as Supplier. Answer the first forecast in full and on time | "Commitment sent" |
| 2 | Sign in as Planner in a private window. Find that order | Green, without reloading |
| 3 | As Supplier, change the quantity to one less | The planner's line turns yellow |
| 4 | As Planner, change the order's end date | "Changed since sent" |
| 5 | Publish it again | The supplier is asked to reply again |
| 6 | As Buyer, try to create a requisition for it | Refused: waiting for the supplier |
| 7 | As Supplier, commit again. As Buyer, create a partial requisition | Balance goes down by that quantity |
| 8 | Wait ten seconds | The requisition has an ERP number |
| 9 | As Planner, delete another order that was sent to Bellwood Drives | The supplier sees it as cancelled |
| 10 | Import `samples/planned-orders-from-erp.csv` | Five orders after matching the headings |
| 11 | As Admin, invite a viewer and open the link in a private window | The viewer can look but has no action buttons |
| 12 | Stop and start the demo | Everything is still there |

## Not tested yet

- Mac and Windows computers. The application was run on Linux with Node.js 22 and Chrome
- Safari, Firefox and Edge
- The container image and the AWS steps
- A connection to a real ERP or supplier network
- Large data volumes and many people at once
- An independent security test
