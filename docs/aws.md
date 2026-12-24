# Run it on AWS

These steps have not been run in an AWS account yet, and the container image has not been built. Try them in a test account first.

## The setup

One small EC2 instance runs the application in a container. Its data sits on an encrypted EBS disk. An Application Load Balancer in front provides HTTPS.

The application needs exactly one running copy, because the planning rules run in memory and the database is a single file. Do not put it in an auto scaling group with more than one instance, and do not keep the database on EFS. If you later need more than one copy, move the data to Amazon RDS for PostgreSQL. `server/store.js` holds the storage code, and `server/cockpit.js` would need changes too.

## Steps

1. **Certificate.** In AWS Certificate Manager, request a certificate for your address, such as `forecast.your-company.example`, in the Region you will use.
2. **Security groups.** Create one for the load balancer that allows port 443 from the internet. Create one for the instance that allows port 3000 from the load balancer's group only. Do not open port 22.
3. **Role.** Create an IAM role for EC2 with the policy `AmazonSSMManagedInstanceCore`. It lets you open a command window through Session Manager instead of SSH.
4. **Instance.** Launch Amazon Linux 2023 on a `t3.small` with that role, the instance security group and an encrypted 20 GB gp3 disk. It needs a route to the internet to fetch the container base image.
5. **Copy the files.** Make a zip of the project folder. Name the folder `forecastbridge` and the zip `forecastbridge.zip`. Leave out `data` and `.git`. Upload the zip to a private S3 bucket. Give the role permission to read that one object.
6. **Install.** Connect with Session Manager and run:

   ```
   sudo dnf install -y docker unzip
   sudo systemctl enable --now docker
   cd /tmp && aws s3 cp s3://YOUR-BUCKET/forecastbridge.zip . && sudo unzip forecastbridge.zip -d /opt
   cd /opt/forecastbridge && sudo docker build -t forecastbridge .
   sudo mkdir -p /srv/forecastbridge && sudo chown 1000:1000 /srv/forecastbridge
   ```

7. **Settings.** Create `/etc/forecastbridge.env` with `sudo nano /etc/forecastbridge.env`, then run `sudo chmod 600 /etc/forecastbridge.env`:

   ```
   PUBLIC_URL=https://forecast.your-company.example
   ADMIN_EMAIL=you@your-company.example
   TRUST_PROXY=1
   SIMULATION=1
   ```

   `SIMULATION=1` fills it with the simulated data. For real data, leave that line out and use an empty folder in place of `/srv/forecastbridge`.

8. **Start.**

   ```
   sudo docker run -d --name forecastbridge --restart unless-stopped --env-file /etc/forecastbridge.env -p 3000:3000 -v /srv/forecastbridge:/data forecastbridge
   sudo docker logs forecastbridge
   ```

   The log shows a one-time link for the administrator password. It works once the next two steps are done.

9. **Load balancer.** Create an internet-facing Application Load Balancer in two Availability Zones. Add an HTTPS listener on 443 with your certificate, and a target group for the instance on port 3000 with the health check path `/healthz`.
10. **Address.** In Route 53 or your own DNS, point your address at the load balancer. Then open the administrator link.

## Look after it

- **Backups.** A copy of the database is written to `/srv/forecastbridge/backups` every day and kept for 14 days. Also schedule daily EBS snapshots with Data Lifecycle Manager, so that a copy exists away from the instance.
- **Restore.** Stop the container, move `forecastbridge.db`, `forecastbridge.db-wal` and `forecastbridge.db-shm` aside, copy a backup to `forecastbridge.db`, and start it again.
- **Update.** Unzip the new version, build the image, then run `sudo docker rm -f forecastbridge` and the start command again. Data stays in `/srv/forecastbridge`. People are cut off for a few seconds.
- **Alerts.** Set a CloudWatch alarm on the target group's unhealthy host count.

## Before real suppliers use it

Have your security team review it. Accounts use passwords, without single sign-on or a second factor yet. The application does not send email, so administrators pass on invitation links themselves.
