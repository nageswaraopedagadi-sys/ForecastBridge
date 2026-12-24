# Administration guide

For the person who runs ForecastBridge. To install it on AWS, see [Run it on AWS](aws.md).

![Admin page with people, connected systems and the security log](images/5-admin-people.png)

## First start

Set `ADMIN_EMAIL` and start with `npm start`. A link is printed that works once, for three days. Open it and choose a password.

## People

- **Add someone.** Choose a role and create an invitation. ForecastBridge does not send email, so pass the link on yourself. For a supplier, also choose which supplier they work for.
- **Forgotten password.** Choose **New password link**.
- **Someone leaves.** Choose **Turn off**. Their sessions end at once. Their name stays on past actions.
- The last administrator cannot be turned off or given another role.
- A supplier account cannot become a staff account, or the other way round. Add a new one.

## Connected systems

Create one API key for each system. It is shown once. Remove a key when a system no longer needs it. **Message delivery** shows how many messages wait and the last error.

## Settings

| Setting | Meaning |
| --- | --- |
| `ADMIN_EMAIL` | First administrator |
| `PUBLIC_URL` | The address people type. It must start with `https://`, except on your own computer |
| `TRUST_PROXY` | `1` when a load balancer sits in front. Leave it out otherwise |
| `DATABASE_FILE` | Where the database is kept. Default `data/forecastbridge.db` |
| `BACKUP_DIR` | Where daily backups go. The last 14 are kept |
| `WEBHOOK_URL` | Where to send messages |
| `WEBHOOK_SECRET` | Signs those messages. At least 32 characters |
| `SIMULATION` | `1` fills an empty database with simulated data |
| `PORT`, `HOST` | Default port 3000 on every network interface |

Never store real values for these in the repository.

Settings for the planning process, such as days to reply, are in the application under **Data and settings**.

## Backup and restore

- Set `BACKUP_DIR` for a daily copy, and keep another copy on a different machine.
- **Download the database** on the Admin page gives a copy at any time. It contains all data and password hashes, so store it safely.
- To restore, stop the application, move the database file and its `-wal` and `-shm` files aside, put the backup in its place, and start again.

## Updating

1. Take a backup.
2. Stop the application and replace the program files. Leave the data folder alone.
3. Run `npm test`, then start.

## Health and problems

`/healthz` answers `{"ok":true}` while the application and its database work.

| Message at start | Cause |
| --- | --- |
| "Already running with this data" | Another copy uses the same database. Only one may |
| "PUBLIC_URL must start with https://" | Passwords would travel unprotected |
| "This database holds simulated data" | Use a new database file for real data |
| "Port 3000 is already in use" | Set `PORT` to another number |
