# ForecastBridge

ForecastBridge is a working web application for supplier demand and forecast collaboration, with any ERP. Planners send forecasts for planned orders, suppliers commit a quantity, date and price on their own site, and buyers turn commitments into purchase requisitions.

![Overview with the count of covered orders and orders by month](docs/images/1-planner-overview.png)

*Shown with sample data.*

## What it does

- Shows every open planned order with a traffic light, so shortfalls and late dates stand out
- Sends forecasts to up to three suppliers for each order, and tells them when the plan changes
- Gives suppliers a site of their own, where they see only their own forecasts
- Turns commitments into full or partial requisitions, and never without a commitment
- Keeps the source list and supplier prices up to date
- Imports planned orders from any ERP, and exports to Excel or text
- Has sign-ins with five roles, and a signed interface for other systems

It runs as one Node.js program with a built-in database, and has no packages to install. The [documentation](docs/README.md) holds the functional and technical specifications and all guides.

## Try it in your browser

The website link in the **About** box on the GitHub page opens ForecastBridge with sample data. There is nothing to install. This version has no sign-ins, the supplier's side is a tab, and changes disappear when you reload. For the full application, run it as described below.

## Run it on your computer

You need one thing installed: **Node.js 22.16 or newer**. Get the version marked LTS from https://nodejs.org and accept the defaults. There is nothing else to download.

1. Get the files. On the GitHub page, choose **Code**, then **Download ZIP**, and unzip it. If you use GitHub Desktop, you already have the folder.
2. Open a command window.
   - Mac: open Terminal.
   - Windows: open Command Prompt.
3. Type `cd ` with a space after it, drag the ForecastBridge folder onto the window, and press Enter.
4. Start it:

   ```
   npm run demo
   ```

5. Open http://localhost:3000 in your browser. Under "Try it as", choose Planner, Buyer, Supplier or Admin.

Keep the command window open while you use it. Press Ctrl+C there to stop. Your changes are kept for next time.

| To do this | Type this |
| --- | --- |
| Start | `npm run demo` |
| Start again with fresh data | `npm run demo:reset` |
| Use another port on a Mac | `PORT=3001 npm run demo` |
| Use another port on Windows | `set PORT=3001`, press Enter, then `npm run demo` |

If Windows says that running scripts is disabled, you are in PowerShell. Use Command Prompt, or type `node server/index.js --demo`.

Started this way, it uses sample data and listens on your own computer only. Nobody else can open it, and it sends nothing out.

## A ten minute tour

Use two browser windows, one of them private, so that you can be two people at once.

1. **Supplier.** Bellwood Drives has three forecasts to answer. Choose "Fill in as requested", add a price, and send the commitment.
2. **Planner.** The Overview updates by itself. In the Workbench, choose plant 1000 and project P-2701 to see traffic lights, late replies and changed plans.
3. **Planner.** Tick an order that has not been sent, add a supplier, then publish to that supplier. Simulated suppliers answer in under a minute, sometimes short or late.
4. **Buyer.** Tick an order with a commitment and create a full or partial requisition. The simulated ERP returns its number about ten seconds later.
5. **Admin.** Open Admin at the top right to invite someone, create a key for an ERP, or read the security log.
6. **Planner.** In Data and settings, import `samples/planned-orders-from-erp.csv`. Its headings are unusual on purpose, so you can match them once and save the match.

## The sample data

Twelve suppliers, four projects, three plants and more than sixty planned orders, all made up. Dates are worked out from the day you first start it. Bellwood Drives never answers by itself, because you play that supplier.

## Change the name

Edit `app.json` and start the application again.

## Run it for real

- [Run it on AWS](docs/aws.md)
- [Connect an ERP](docs/api.md)
- [Administration guide](docs/administration.md)
- [Security](docs/security.md)
- [Testing](docs/testing.md)

| Setting | Meaning |
| --- | --- |
| `ADMIN_EMAIL` | First administrator. A one-time link is printed at the first start |
| `PUBLIC_URL` | The address people type, starting with `https://` |
| `TRUST_PROXY` | `1` when a load balancer sits in front |
| `DATABASE_FILE` | Where the database is kept |
| `BACKUP_DIR` | Where daily backups go. The last 14 are kept |
| `WEBHOOK_URL`, `WEBHOOK_SECRET` | Where to send messages, and the secret (32 characters or more) that signs them |
| `SIMULATION` | `1` fills an empty database with the simulated data, with real sign-ins |
| `PORT`, `HOST` | Defaults to port 3000 on every network interface |

Start with `npm start`. Run exactly one copy for each database. `npm test` runs the checks.

## License

ForecastBridge is available under the [MIT License](LICENSE). It includes ExcelJS, which has [its own MIT license](web/vendor/exceljs.LICENSE).
