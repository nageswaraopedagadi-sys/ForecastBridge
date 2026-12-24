# Decisions and next steps

## Decided

| Decision | Reason |
| --- | --- |
| Work with any ERP, not one product | Companies run different systems. Data comes by file or through one neutral interface |
| A full quantity on a late date is yellow | Late supply still endangers the project |
| No requisition before the supplier commits | Quantity, date and price would be guesses |
| Limit the total over all suppliers to the plan | Checking each supplier alone lets two of them together exceed it |
| Suppliers get a site of their own | They must never see other offers |
| Prices follow commitments at once | The latest price is always at hand. An approval step may follow |
| One process with SQLite | Simple to run and exact about balances. PostgreSQL can follow when more than one copy is needed |
| Simulated data with partners that answer | The whole process can be shown without real data |

## Next steps, in suggested order

1. Connect one real ERP and prove the process from start to finish.
2. Run on AWS in a test account, then have security reviewed.
3. Single sign-on for staff, and a second factor for suppliers.
4. Email for invitations, new forecasts and reminders.
5. Approval when a price rises by more than a set percentage.
6. Several deliveries in one commitment, such as 60 in March and 40 in April.
7. Several ERPs in one installation, with the source system on every record.
8. Rolling forecasts by week or month, with a firm period.

## Open questions

- Which ERP is connected first?
- Which suppliers answer on their own site, and which through a network, EDI or email?
- Should every commitment change the supplier price, even if that supplier is not chosen?
- How long must history be kept?
