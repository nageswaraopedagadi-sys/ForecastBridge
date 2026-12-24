# Security

## What protects the application

| Area | What is done |
| --- | --- |
| Passwords | At least 12 characters. Stored as scrypt hashes, each with its own salt |
| Sessions | Last 12 hours and extend with use. The cookie cannot be read by scripts and is not sent from other sites. It travels only over HTTPS outside your own computer |
| Invitation links | Work once, for three days. The secret part of the address never reaches a server log |
| API keys | Shown once and stored only as a hash |
| Guessing | Eight failed tries for an account, or 40 from one address, lead to a wait of up to 15 minutes |
| Roles | Checked on the server for every request, not only in the page |
| Suppliers | The server builds their answer from their own lines. Requests for staff data are refused |
| Input | Every value from a request is checked for type and length before the rules see it |
| Other sites | Requests that change something must come from the application's own address |
| Browser | A strict content policy allows only the application's own scripts and connections. The pages cannot be framed |
| Outgoing messages | Signed with HMAC-SHA256 and a timestamp |
| Exports | Text exports disarm cells that a spreadsheet would run as a formula |
| Record | Sign-ins, failed sign-ins and changes to people and keys are in the security log. Planning actions are in Activity |

## What is not there yet

- Single sign-on and a second sign-in factor
- Encryption of the database file by the application. Use an encrypted disk
- Personal data export and deletion tools
- An independent security review or penetration test

Have your security team review it before real suppliers use it.

## Keep out of the repository

- The `data` and `backups` folders, and any `.env` file. `.gitignore` already leaves them out
- API keys, webhook secrets and passwords
- Real supplier, price or order data, including in screenshots and samples

The demo password in `server/index.js` is public on purpose. It exists only in demo mode, which other computers cannot reach.

## Reporting a problem

Tell the owner of this repository privately. Do not open a public issue about a weakness.
