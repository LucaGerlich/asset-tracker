# Asset Tracker — Deployment Guide

Docker Compose is the main way to self-host. [Vercel](#vercel) and [bare metal](#bare-metal) work too.

You need PostgreSQL 16. The Compose setup includes it.

## Docker Compose

You need a server with Docker and the Compose plugin, `git` and `openssl`.

### 1. Get the code

```bash
git clone https://github.com/LucaGerlich/asset-tracker.git
cd asset-tracker
```

### 2. Create `.env`

Generate `BETTER_AUTH_SECRET`, `ENCRYPTION_KEY` and `CRON_SECRET` before the first `up`. The app
refuses to start when one is missing or still an example value. The commands below copy the example
file and append your settings with fresh secrets. Later lines win. Run them once.

```bash
cp .env.example .env
DB_PASSWORD=$(openssl rand -hex 24)
cat >> .env <<EOF

# Docker Compose install
POSTGRES_PASSWORD=$DB_PASSWORD
DATABASE_URL=postgresql://assettracker:$DB_PASSWORD@db:5432/assettracker?schema=assettool
DB_PORT=127.0.0.1:5432
BETTER_AUTH_URL=http://localhost:3000
BETTER_AUTH_SECRET=$(openssl rand -base64 32)
ENCRYPTION_KEY=$(openssl rand -hex 32)
CRON_SECRET=$(openssl rand -hex 32)
EOF
chmod 600 .env
```

`BETTER_AUTH_URL` is the address you open in the browser. Keep `http://localhost:3000` for a local
test. On a server, change it to your `https://` domain.

Keep a copy of `.env` somewhere safe. Without `ENCRYPTION_KEY` and `BETTER_AUTH_SECRET`,
encrypted data and MFA enrolments are lost.

### 3. Build and start

```bash
docker compose --profile with-db up -d --build
```

This starts the database, runs the migrations once (the `migrate` service) and then starts the app.
Check that the app is ready:

```bash
curl -fsS --retry 30 --retry-delay 2 --retry-all-errors http://localhost:3000/api/health/ready
```

### 4. Create the first administrator

Open your `BETTER_AUTH_URL` in a browser and go to `/setup`. The sign-in page sends you there while
there are no users. The wizard creates your organization and the first administrator (password:
12 characters or more). After that, `/setup` is closed.

Do this right after the first start: whoever opens `/setup` first owns the instance.

### 5. Add HTTPS

Point a DNS record at the server and put a [reverse proxy](#reverse-proxy) in front of the app.
Then add `APP_PORT=127.0.0.1:3000` to `.env`, so that only the proxy reaches the app, and run
`docker compose --profile with-db up -d --build`.

### 6. Set up cron jobs

See [Cron jobs](#cron-jobs). Without them, no scheduled notifications, reports or cleanups run.

### External database

Set `DATABASE_URL` in `.env` to your database, ending in `?schema=assettool`, and start without the bundled one:

```bash
docker compose --profile app-only up -d --build
```

Use `--profile app-only` wherever this guide says `--profile with-db`.

## Settings

[`.env.example`](../.env.example) documents every variable. Compose passes `.env` to the app.
After a change, run `docker compose --profile with-db up -d` to apply it.

| Variable                                       | Notes                                                                         |
| ---------------------------------------------- | ----------------------------------------------------------------------------- |
| `EMAIL_PROVIDER`, provider key, `EMAIL_FROM`   | Outgoing email. You can also set it under Admin Settings > Email              |
| `STORAGE_PROVIDER`                             | `local` (default), `s3` or `azure`. See [File storage](#file-storage)         |
| `MICROSOFT_CLIENT_ID`, `_SECRET`, `_TENANT_ID` | Microsoft sign-in. The redirect URI is in `.env.example`                      |
| `SSO_DEFAULT_ORGANIZATION_ID`                  | New Microsoft users join this organization. Without it they are refused       |
| `SUPER_ADMIN_EMAILS`                           | Needed for platform admin pages once you have more than one organization      |
| `TRUSTED_PROXY_HOPS`                           | Number of reverse proxies in front of the app (default 1)                     |
| `ALLOW_PUBLIC_SIGNUP`                          | Leave unset. `true` lets anyone create an organization at `/register`         |
| `CONTROL_PLANE_SECRET`                         | Leave unset. It switches on [cloud mode](#cloud-mode-hosted-service-operator) |

### Database schema

The app uses the PostgreSQL schema `assettool`. `DATABASE_URL` must end with `?schema=assettool`,
otherwise migrating an empty database fails with error `P1014`. To use another schema, set
`DB_SCHEMA` (for example `public`) and the same `?schema=` value **before the first build**. The image, the migrations and the running app must use the
same value, and Compose passes it to all three. Do not change it on an existing database.

### Values fixed at build time

`BETTER_AUTH_URL`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `NEXT_PUBLIC_SENTRY_DSN` are also used when
the image is built. After you change one, rebuild with `docker compose --profile with-db up -d --build`.

### Client address behind a proxy

Rate limits, sign-in limits and audit entries use the client address from `X-Forwarded-For`,
counted from the right. Set `TRUSTED_PROXY_HOPS` to the real number of proxies that append to that
header: `1` for a single Caddy, nginx or Vercel (default), `2` with a CDN in front of nginx, `0` to
ignore the header. With `0`, or when the header is shorter than the setting, all clients share one
rate-limit bucket.

## Reverse proxy

### Caddy

Install Caddy (`sudo apt install -y caddy`) and put this in `/etc/caddy/Caddyfile`:

```
assets.example.com {
    reverse_proxy localhost:3000
}
```

Then run `sudo systemctl restart caddy`. Caddy gets and renews the certificate itself.

### nginx

```nginx
server {
    server_name assets.example.com;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        client_max_body_size 50m;
    }
}
```

Add a certificate with `sudo certbot --nginx -d assets.example.com`.

## Cron jobs

Each job is a `GET` request with `Authorization: Bearer <CRON_SECRET>`. Vercel runs them from
`vercel.json`, in UTC. Everywhere else, use your own scheduler.

| Endpoint                      | Schedule     | Purpose                                     |
| ----------------------------- | ------------ | ------------------------------------------- |
| `/api/cron/sessions`          | `0 1 * * *`  | Remove expired sessions                     |
| `/api/cron/notifications`     | `0 2 * * *`  | Notifications and reminders                 |
| `/api/cron/workflows`         | `0 3 * * *`  | Scheduled automation rules                  |
| `/api/cron/check-trials`      | `0 3 * * *`  | Legacy billing only; does nothing otherwise |
| `/api/cron/gdpr-retention`    | `0 4 * * *`  | Audit logs, records without an organization |
| `/api/cron/ldap-sync`         | `0 5 * * *`  | LDAP user sync                              |
| `/api/cron/cleanup`           | `0 6 * * *`  | Remove expired cache and rate-limit rows    |
| `/api/cron/scheduled-reports` | `0 7 * * *`  | Send scheduled reports                      |
| `/api/cron/access-expiry`     | `30 7 * * *` | End temporary access                        |
| `/api/cron/intune-sync`       | `0 8 * * *`  | Microsoft Intune sync                       |
| `/api/cron/overdue-returns`   | `0 9 * * *`  | Overdue return notices                      |

On a server, run `crontab -e` and add these lines. Put your `CRON_SECRET` in the first line.

```cron
CRON_SECRET=replace-with-your-cron-secret
APP=http://127.0.0.1:3000

0 1 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" $APP/api/cron/sessions >/dev/null
0 2 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" $APP/api/cron/notifications >/dev/null
0 3 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" $APP/api/cron/workflows >/dev/null
0 3 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" $APP/api/cron/check-trials >/dev/null
0 4 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" $APP/api/cron/gdpr-retention >/dev/null
0 5 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" $APP/api/cron/ldap-sync >/dev/null
0 6 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" $APP/api/cron/cleanup >/dev/null
0 7 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" $APP/api/cron/scheduled-reports >/dev/null
30 7 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" $APP/api/cron/access-expiry >/dev/null
0 8 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" $APP/api/cron/intune-sync >/dev/null
0 9 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" $APP/api/cron/overdue-returns >/dev/null
```

## File storage

With `STORAGE_PROVIDER=local`, attachments are written to `/app/uploads`. Compose keeps them in the
`uploads_data` volume.

For S3 or an S3-compatible service:

```env
STORAGE_PROVIDER=s3
STORAGE_BUCKET=assettracker-files
STORAGE_REGION=eu-central-1
STORAGE_ACCESS_KEY=...
STORAGE_SECRET_KEY=...
# STORAGE_ENDPOINT=https://s3.example.com
```

For Azure Blob Storage, set `STORAGE_PROVIDER=azure`, `STORAGE_AZURE_CONNECTION_STRING` and
`STORAGE_AZURE_CONTAINER`.

Storage endpoints that an organization sets under Admin > Settings > Storage must be public https
URLs. To allow an internal one such as `http://minio:9000`, set
`ALLOW_PRIVATE_STORAGE_ENDPOINTS=true` (ignored in cloud mode).

## Backups

Back up three things: the database, the uploaded files and `.env`.

```bash
docker compose exec -T db pg_dump -U assettracker assettracker | gzip > backup.sql.gz
docker compose cp app:/app/uploads ./uploads-backup
```

A daily database backup in `crontab -e` (create `/backups` first):

```cron
0 2 * * * cd /opt/asset-tracker && docker compose exec -T db pg_dump -U assettracker assettracker | gzip > /backups/assettracker_$(date +\%Y\%m\%d).sql.gz
```

Restore into an **empty** database, before the app has run its migrations:

```bash
docker compose --profile with-db up -d --wait db
gunzip -c backup.sql.gz | docker compose exec -T db psql -v ON_ERROR_STOP=1 -U assettracker assettracker
docker compose --profile with-db up -d
```

To move to another server or provider, see the
[database migration guide](DATABASE_MIGRATION_GUIDE.md).

A backup covers the whole installation. To hand one organization its own records
and files, see [Data export](DATA_EXPORT.md).

## Updating

Take a backup first. Then:

```bash
git pull
docker compose --profile with-db up -d --build
```

The `migrate` service applies new migrations before the app starts. To run it by hand:

```bash
docker compose run --rm migrate
```

## Vercel

1. Fork the repository and import it in Vercel. The framework preset is Next.js.
2. Create a PostgreSQL 16 database. End `DATABASE_URL` with `?schema=assettool`
   (see [Database schema](#database-schema)).
3. Add these variables for Production: `DATABASE_URL`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`,
   `ENCRYPTION_KEY`, `CRON_SECRET`.
4. Use S3 or Azure [file storage](#file-storage). Files on Vercel's disk do not persist.
5. Deploy, then open `/setup`.

`vercel.json` already sets the build command and the cron jobs. **Do not override the build command
in the dashboard.** On production builds it checks the environment, runs the migrations and encrypts
any plain licence keys. Preview builds do not migrate. Give Preview its own `DATABASE_URL`, never
the production database.

## Bare metal

You need Node.js 22, [Bun 1](https://bun.sh/) and PostgreSQL 16.

```bash
sudo -u postgres psql -c "CREATE USER assettracker WITH PASSWORD 'choose-a-password';"
sudo -u postgres createdb -O assettracker assettracker

git clone https://github.com/LucaGerlich/asset-tracker.git
cd asset-tracker
cp .env.example .env
```

Edit `.env`: set `DATABASE_URL`
(`postgresql://assettracker:choose-a-password@localhost:5432/assettracker?schema=assettool`),
`BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`,
`ENCRYPTION_KEY` and `CRON_SECRET`. `.env.example` shows how to generate the secrets. Then:

```bash
bun install --frozen-lockfile
bun run build     # also runs the migrations against DATABASE_URL
bun run start
```

Keep `bun run start` running with a process manager such as systemd or PM2. Then open `/setup`, and
add the [reverse proxy](#reverse-proxy) and [cron jobs](#cron-jobs).

To update, first discard the schema rewrite that the build made in `prisma/`:

```bash
git restore prisma
git pull
bun install --frozen-lockfile
bun run build
```

Then restart the app.

## Troubleshooting

**The app does not start.** The log names any missing or invalid variable.

```bash
docker compose logs app --tail 50
docker compose logs migrate
docker compose run --rm migrate bunx prisma migrate status
```

**"relation does not exist".** Migrations are missing, or `DB_SCHEMA` differs between build and
runtime. Run `docker compose --profile with-db up -d --build`.

**Database password rejected.** PostgreSQL sets the password only when it creates the volume.
Changing `POSTGRES_PASSWORD` later has no effect on an existing database.

**"no matching decryption secret".** `BETTER_AUTH_SECRET` changed. Restore the old value. Otherwise
users must sign in again and set up MFA again.

**Email is not sent.** Send a test email from Admin Settings > Email, then check
`docker compose logs app | grep -i email`.

**Locked out as the only administrator.** `docker compose run --rm migrate node scripts/create-admin.mjs`
creates a new administrator. It belongs to no organization, so use it for recovery only.

## Marketing site and the app

The app serves no marketing pages: `/` sends signed-in users to the dashboard and everyone else to the sign-in page, and `robots.txt` disallows all crawling. Public pages (landing, pricing, terms, privacy) belong on a separate marketing site, for example at `https://<domain>` with the app at `https://app.<domain>`.

1. Set `BETTER_AUTH_URL=https://app.<domain>` for the app.
2. Optionally set `NEXT_PUBLIC_MARKETING_URL=https://<domain>` (a bare origin, `https` in production). The sign-in and register pages then link to `/terms` and `/privacy` on that origin; without it they show no legal links.
3. Re-point everything machine-to-machine at the app host: OAuth/SSO redirect URIs at the identity providers, the SCIM base URL configured at IdPs, the Stripe webhook URL, outbound webhook/API-key integrations, and Intune/MDM callbacks.

## Cloud mode (hosted service operator)

Self-hosted installs skip this section: without `CONTROL_PLANE_SECRET` organization status, features and limits come from the self-hosted policy and stored plan values are ignored.

With `CONTROL_PLANE_SECRET` set, the app runs in cloud mode and works with a separate control plane:

- **Configuration:** `CONTROL_PLANE_SECRET` (32+ characters), `NEW_ORG_ENTITLEMENTS` (what a new organization gets), `SUPER_ADMIN_EMAILS` (at least one address), optional `CONTROL_PLANE_WEBHOOK_URL` and `BILLING_URL`. The production build and the server refuse to start with an incomplete configuration. Run `scripts/set-deployment-mode.ts` once against the hosted database so that a server without the secret refuses to start on it (it takes `--schema` and, to write, `--confirm`).
- **Database schema:** set `DB_SCHEMA=public` and end `DATABASE_URL` with `?schema=public`.
- **Mail:** a working provider is required (`EMAIL_PROVIDER`, `EMAIL_FROM` and the provider key, with a confirmed sender). Administrators of organizations added in Admin > Settings > Organizations set their password through a mailed link.
- **Order:** deploy, open `/setup` at once with an address from `SUPER_ADMIN_EMAILS`, then run `scripts/set-deployment-mode.ts`. The steps for Vercel are in [Environments](ENVIRONMENTS.md#setting-up-a-hosted-cloud-mode-environment-on-vercel).
- **Internal API** (`/api/internal/orgs/...`): list organizations, push entitlements, suspend, lock and reactivate, authenticated with the shared secret (and `CONTROL_PLANE_SECRET_PREVIOUS` during a rotation). It answers 404 outside cloud mode. The app's rate limiter sits in front of it, so the control plane must retry on 429. There is no create endpoint: organizations are created in the app (the first by `/setup`, then Admin > Settings > Organizations) or by registration.
- **Deleting an organization:** `POST /api/internal/orgs/{id}/purge` deletes a locked organization with all its rows and its files in the app's storage, or with `dryRun` only reports what that would be; a repeated call continues where the last one stopped. A storage bucket the organization configured itself is not touched, and in cloud mode the app offers no other way to delete an organization. If your bucket keeps old versions or deleted objects, set a rule that removes them, or the files stay there.
- **Status vocabulary:** the control plane's "suspended" is the app's read-only state (`suspend`); after 14 days the app locks the organization itself. "Locked" (`lock`) is operator-only and takes effect at once. `reactivate` clears both.
- **Events:** `org.created` is sent, signed, once the organization's first administrator exists. The administrator is the billing contact, so every organization created since 0.19.2 has one.
- **Billing handoff:** the billing settings post a signed, single-use token to `BILLING_URL`.

### Rotating the shared secret

The app signs with a new secret as soon as it has it, so the control plane must learn it first:

1. Control plane: add the new value as its additional verification secret (it now accepts both).
2. App: set the new value as `CONTROL_PLANE_SECRET` and the old one as `CONTROL_PLANE_SECRET_PREVIOUS`; deploy.
3. Control plane: make the new value its current secret and keep the old one for verification.
4. App: remove `CONTROL_PLANE_SECRET_PREVIOUS`; deploy.
5. Control plane: remove the old value.

Rotate on any suspicion of exposure, when a person or device with access changes, and once a year.
