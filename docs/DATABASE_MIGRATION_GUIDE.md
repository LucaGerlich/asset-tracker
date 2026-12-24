# Asset Tracker — Database Migration Guide

How to move the PostgreSQL database to a new server or provider. For installing and updating, see the
[deployment guide](DEPLOYMENT.md).

The move is: stop the app, `pg_dump`, restore into an empty database, point `DATABASE_URL` at it.

## Before you start

- A new, empty PostgreSQL 16 database.
- `ENCRYPTION_KEY` and `BETTER_AUTH_SECRET` from the old install. `ENCRYPTION_KEY` protects licence
  keys and stored integration credentials. `BETTER_AUTH_SECRET` protects MFA secrets and backup codes.
  With different values that data cannot be read.
- The old `DB_SCHEMA` value (default `assettool`). Use the same one on the new install. The dump
  keeps the schema names. The app's `DATABASE_URL` ends in `?schema=<DB_SCHEMA>`. Remove that part
  for `psql`, `pg_dump` and `pg_restore`, which reject it.
- If the database was used in cloud mode, `system_settings` carries a marker. The app then refuses to
  start without `CONTROL_PLANE_SECRET`.
- A maintenance window.

## 1. Export

Stop the app first, so that nothing changes during the dump.

Docker Compose database:

```bash
docker compose stop app
docker compose exec -T db pg_dump -U assettracker --no-owner --no-acl --format=custom assettracker > export.dump
```

External database:

```bash
pg_dump "OLD_DATABASE_URL" --no-owner --no-acl --format=custom > export.dump
```

On Supabase, use the session-mode URL (port 5432) and exclude its internal schemas with
`--exclude-schema='auth|storage|realtime|supabase_*|graphql*|pgbouncer|pgsodium*|vault|extensions'`.

## 2. Restore

Restore **before** the app runs migrations on the new database. The database must be empty.

Docker Compose database, with `.env` already created as in the deployment guide:

```bash
docker compose --profile with-db up -d --wait db
docker compose exec -T db pg_restore -U assettracker --no-owner --no-acl -d assettracker < export.dump
```

External database:

```bash
pg_restore --no-owner --no-acl -d "NEW_DATABASE_URL" export.dump
```

For a large database add `--jobs=4` (not possible when reading from standard input).

## 3. Check

```bash
psql "NEW_DATABASE_URL"
```

Replace `assettool` with your `DB_SCHEMA`.

```sql
SELECT count(*) FROM assettool."user";
SELECT count(*) FROM assettool.asset;
SELECT count(*) FROM assettool.organizations;
SELECT count(*) FROM assettool._prisma_migrations WHERE finished_at IS NOT NULL;
```

The `cache` and `rate_limits` tables may be empty. That is fine.

## 4. Point the app at the new database

Set `DATABASE_URL` in `.env` (or in your host's environment variables). Add `DATABASE_SSL=true` if
the provider requires SSL and does not say so in the URL. Then start the app:

```bash
docker compose --profile with-db up -d --build     # bundled database
docker compose --profile app-only up -d --build    # external database
```

On Vercel, redeploy. Check the migration state:

```bash
docker compose run --rm migrate bunx prisma migrate status
```

Sign in, open the asset list, create a test record and look at the audit log. Copy the uploaded files
too if you use local storage. Keep the old database for a few days.

## Troubleshooting

**Pending migrations.** Run `docker compose run --rm migrate`.

**`_prisma_migrations` is missing.** You restored only part of the database. Restore the full dump
into an empty database. Use `prisma migrate resolve --applied <name>` only if you are sure that the
schema already contains that migration. It must then be run for every applied migration in
`prisma/migrations`, one by one. A wrong entry makes later migrations fail or skip changes.

**"permission denied for table".** The new database user does not own the objects. As a superuser,
with your schema name:

```sql
GRANT USAGE ON SCHEMA assettool TO assettracker;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA assettool TO assettracker;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA assettool TO assettracker;
```

Restoring with `--no-owner` as the app's own user avoids this.

**Users are signed out or MFA fails.** `BETTER_AUTH_SECRET` differs from the old install.
