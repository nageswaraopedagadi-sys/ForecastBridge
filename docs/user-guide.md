# User guide

Every example here uses simulated data. To follow along, start the demo as described in the [README](../README.md).

## Planner

### See what needs you

The Overview opens first. The large figure is the number of open orders whose commitments meet quantity and date. Choose any count beside it to open those lines.

![Overview with the count of covered orders, items to act on and orders by month](images/1-planner-overview.png)

### Send a forecast

1. Open **Workbench** and choose **Change selection**. Pick a plant and at least one more field, then **Execute**.
2. Tick one or more lines.
3. Choose **Add supplier**, pick one and confirm. Repeat for up to three suppliers.
4. Tick the lines with a supplier and choose **Publish to supplier**.

![Workbench with traffic lights, filters and planned orders](images/2-planner-workbench.png)

### Read the answer

- **Green** meets quantity and date.
- **Yellow** is short or late. Point at the light to see by how much.
- **Overdue** means the reply date has passed.
- **Changed since sent** means the supplier still has old numbers. Publish again.

### Change or cancel an order

Choose the order number. Change quantity or dates under **Change the plan**, then publish again. To cancel, tick the line and choose **Delete order**. This cannot be undone.

### Import planned orders

1. Open **Data and settings**.
2. Choose a file or paste rows with headings, then **Check rows**.
3. Say what each unknown heading means. Give the matching a name and save it.
4. Choose **Import**.

Tick "This is a full extract" only if the file holds every open order for its plants. Orders missing from it are deleted and their suppliers are told.

To practise, use `samples/planned-orders-from-erp.csv`.

## Buyer

### Create requisitions

1. In the **Workbench**, choose the filter **Ready for requisition**.
2. Tick the lines and choose **Create PR full** or **Create PR partial**.
3. Check the quantities and choose **Create**.

If a line cannot be converted, the window says why. With several offers on one order, open the order to see a suggested split.

### Hand them to the ERP

Open **Requisitions** and tick "Only those not in the ERP yet". If the ERP is not connected, export the list and load it there. Then enter or import the numbers it gives.

![Requisitions with their ERP numbers](images/4-buyer-requisitions.png)

## Supplier

1. Open the invitation link and choose a password.
2. Forecasts that need a reply come first.
3. Enter quantity, date and unit price. **Fill in as requested** copies the quantity and date you were asked for.
4. Add a note if something needs explaining, then **Send commitment**.

You can update a commitment until the forecast closes.

![Supplier site with forecasts to answer](images/3-supplier-site.png)

## Viewer

A viewer sees the same pages as staff, without the buttons that change something.

## When something does not work

| What you see | What to do |
| --- | --- |
| "Publish the forecast first" | The supplier has not been sent this forecast |
| "Waiting for the supplier to commit" | No answer yet. A requisition needs one |
| "Convert the child components first" | Create requisitions for the listed components first, or select them together |
| "Already has this forecast and nothing changed" | There is nothing new to send |
| "Not set up for plant" | The supplier needs that plant and a connection ID. Import the supplier again with both |
| "Too many attempts" | Wait 15 minutes, or ask an administrator for a new password link |
| "Reconnecting" | The page lost the server and is trying again |
