# Environments

The hosted instances of this repository, which branch feeds each one, and which database
each one uses.

| Environment | Vercel project      | Branch        | URL                                        | Database                                    |
| ----------- | ------------------- | ------------- | ------------------------------------------ | ------------------------------------------- |
| Dev         | `asset-tracker-dev` | `development` | https://asset-tracker-dev-seven.vercel.app | `asset_dev` (own login `asset_dev`)         |
| Demo        | `assett-tracker`    | `master`      | https://assett-tracker.vercel.app          | `postgres`, schema `public` (shared server) |
| Staging     | not set up yet      | `development` | n/a                                        | not set up yet (cloud mode)                 |
| Production  | not set up yet      | `master`      | n/a                                        | `asset_prod` (planned)                      |

All of them live on the Vercel team `lucagerlichs-projects`. The databases run on the
Hetzner PostgreSQL server.

## Release flow

1. Feature and fix branches open pull requests into `development`.
2. Merging into `development` deploys **Dev** and migrates `asset_dev`.
3. A release pull request `development` → `master` deploys **Demo** (later **Production**)
   and migrates its database.

## Migrations

- `vercel.json` runs `prisma migrate deploy` only when `VERCEL_ENV=production`, which is a
  project's production branch. Preview deployments never migrate.
- Rehearse a release's migrations on a copy of the target database before merging into
  `master`: restore a `pg_dump` into a local Postgres of the same major version, run
  `migrate deploy` there, and check the result.
- Never run `npm run build` or `bun run build` locally. Both run `prisma migrate deploy`
  against whatever `DATABASE_URL` your `.env` points at. Use `npx next build` instead.

## Environment variables

Each project has its own secrets (`BETTER_AUTH_SECRET`, `ENCRYPTION_KEY`, `CRON_SECRET`).
Never copy them between environments. `ENCRYPTION_KEY` in particular protects stored
credentials and must stay the same for the lifetime of a database.

Dev runs without `CONTROL_PLANE_SECRET` (so it follows the self-hosted policy, not cloud mode) and has no email, Stripe or SSO configuration, so it cannot
send real mail or touch billing. Set `BETTER_AUTH_URL` and `NEXT_PUBLIC_APP_URL` to the
project's own domain, or sign-in fails.

## Setting up a hosted (cloud mode) environment on Vercel

For a new hosted environment, such as Staging. Follow the order. The variables and the URL
forms below contain no real values.

1. **Create its own Vercel project** and import the repository **without any variables**. A new
   project first deploys the default branch (`master`) as a production deployment. Without
   variables that build stops at the environment check and migrates nothing.
2. **Set the Production Branch** (Settings > Environments > Production > Branch Tracking),
   for Staging `development`. Only a production deployment migrates the database and runs the
   cron jobs. Do this before the first deployment that has variables.
3. **Create its own database and login** on PostgreSQL 16, with the login as the owner of the
   database. The server must be reachable from Vercel and accept TLS with a publicly trusted
   certificate (full chain, matching the host name).
4. **Read the production domain** from the project (Settings > Domains). Do not guess it from
   the project name. `BETTER_AUTH_URL` and `NEXT_PUBLIC_APP_URL` are both set to it, as
   `https://<production-domain>`.
5. **Set up mail** at the provider: confirm the sender address or domain and create an API key.
   Organization administrators get their set-password link by mail, so without working mail
   they cannot sign in.
6. **Add the variables for the Production environment only.** Previews of other branches must
   not get this database or these secrets.

   | Variable                        | Format                                                                                                  |
   | ------------------------------- | ------------------------------------------------------------------------------------------------------- |
   | `DATABASE_URL`                  | `postgresql://<login>:<password>@<host>:5432/<database>?schema=public&sslmode=require&sslaccept=strict` |
   | `DB_SCHEMA`                     | `public`, the same as `?schema=`                                                                        |
   | `BETTER_AUTH_URL`               | `https://<production-domain>`                                                                           |
   | `NEXT_PUBLIC_APP_URL`           | the same                                                                                                |
   | `BETTER_AUTH_SECRET`            | new, `openssl rand -base64 32`                                                                          |
   | `ENCRYPTION_KEY`                | new, `openssl rand -hex 32`                                                                             |
   | `CRON_SECRET`                   | new, `openssl rand -hex 32`                                                                             |
   | `CONTROL_PLANE_SECRET`          | new, 32 or more characters, `openssl rand -hex 32`                                                      |
   | `NEW_ORG_ENTITLEMENTS`          | JSON with exactly `features`, `maxAssets`, `maxUsers` (`null` means no limit)                           |
   | `SUPER_ADMIN_EMAILS`            | email addresses, comma-separated                                                                        |
   | `EMAIL_PROVIDER`                | `brevo`, `sendgrid`, `mailgun` or `postmark`                                                            |
   | `EMAIL_FROM`                    | the confirmed sender address                                                                            |
   | provider key                    | `BREVO_API_KEY`, `SENDGRID_API_KEY`, `POSTMARK_API_KEY`, or `MAILGUN_API_KEY` with `MAILGUN_DOMAIN`     |
   | `STORAGE_PROVIDER`, `STORAGE_*` | S3 or Azure, see [file storage](DEPLOYMENT.md#file-storage); files on Vercel do not persist             |
   | `CONTROL_PLANE_WEBHOOK_URL`     | optional, `https` URL of the control plane's event receiver                                             |
   | `BILLING_URL`                   | optional, bare `https` origin of the billing service                                                    |

   All three mail settings are needed. Leave `DATABASE_SSL` unset; the URL decides (see below).

7. **Deploy** the Production Branch. The build checks the environment and migrates the database.
8. **Open `/setup` at once**, with an email address listed in `SUPER_ADMIN_EMAILS`. The
   production domain is public, and whoever opens `/setup` first owns the instance.
9. **Mark the database as hosted**, from a checkout with `bun install` done. Give
   `DATABASE_URL` explicitly, otherwise Bun takes the one from `.env`. The URL must name the
   port. `read -rs` keeps it out of the shell history.

   ```bash
   read -rs DATABASE_URL && export DATABASE_URL   # paste the URL of this environment
   bun scripts/set-deployment-mode.ts --schema public
   # check the printed target, then repeat it:
   bun scripts/set-deployment-mode.ts --schema public --confirm "<host>:5432/<database>/public"
   unset DATABASE_URL
   ```

**What the control plane needs from the app:** the value of `CONTROL_PLANE_SECRET` and the
address of the production domain. The app in turn gets `CONTROL_PLANE_WEBHOOK_URL` and
`BILLING_URL` from the control plane. See
[cloud mode](DEPLOYMENT.md#cloud-mode-hosted-service-operator) for the interface.

### Encrypted database connection

`?schema=public&sslmode=require&sslaccept=strict` gives a connection that is encrypted and
verified against a publicly trusted certificate, with one `DATABASE_URL` for the build, the app
and the scripts:

- `prisma migrate deploy` knows `sslmode` `disable`, `prefer` and `require`, and verifies the
  certificate only with `sslaccept=strict`. It treats `sslmode=verify-full` as `prefer`, which
  falls back to an unencrypted connection when the server offers no TLS. Do not use it here.
- The app and the scripts use `pg`, which ignores `sslaccept` and currently treats
  `sslmode=require` as `verify-full`. It logs a warning that this changes in `pg` 9. Check this
  URL again before upgrading to that version.

## Test data

Dev and Demo hold three demo tenants created by `prisma/demo-seed.js` (see the README
section "Demo data"). Re-running the seed replaces only those tenants:

```bash
DEMO_SEED_CONFIRM=yes DATABASE_URL=<target> node prisma/demo-seed.js
```
