# Asset Tracker — Deployment Guide

Two deployment options: **VPS with Docker** (recommended for client deployments) or **Vercel** (faster setup, managed hosting).

---

## Prerequisites (both options)

### 1. PostgreSQL Database

You need a PostgreSQL 15+ database. Options:

| Provider                         | Free Tier | Notes                                |
| -------------------------------- | --------- | ------------------------------------ |
| [Supabase](https://supabase.com) | 500 MB    | Easiest, includes connection pooling |
| [Neon](https://neon.tech)        | 512 MB    | Serverless Postgres, good for Vercel |
| [Railway](https://railway.app)   | $5 credit | Simple setup                         |
| Self-hosted (VPS)                | Unlimited | Included in Docker Compose setup     |

### 2. Generate Secrets

Run these locally and save the output — you'll need them for env vars:

```bash
# BETTER_AUTH_SECRET — signs sessions and encrypts TOTP secrets (must be at least 32 characters)
openssl rand -base64 32

# ENCRYPTION_KEY — encrypts sensitive data at rest (API keys, integration credentials)
openssl rand -hex 32

# CRON_SECRET — protects cron job endpoints
openssl rand -hex 16
```

### 3. Clone the Repository

On your deployment machine (or wherever you're building):

```bash
git clone https://github.com/YOUR_USERNAME/assettTracker.git
cd assettTracker
```

---

## Option A: VPS with Docker (Recommended)

Works on any VPS: Hetzner, DigitalOcean, Contabo, AWS EC2, etc.

### Step 1: Server Setup

SSH into your VPS and install Docker:

```bash
# Ubuntu/Debian
sudo apt update && sudo apt install -y docker.io docker-compose-plugin
sudo systemctl enable docker
sudo usermod -aG docker $USER
# Log out and back in for group to take effect
```

### Step 2: Clone and Configure

```bash
git clone https://github.com/YOUR_USERNAME/assettTracker.git
cd assettTracker

# Create production environment file
cp .env.example .env
```

Edit `.env` with your production values:

```bash
nano .env
```

```env
# Database (using the Docker Compose database)
DATABASE_URL=postgresql://assettracker:STRONG_PASSWORD_HERE@db:5432/assettracker
POSTGRES_USER=assettracker
POSTGRES_PASSWORD=STRONG_PASSWORD_HERE
POSTGRES_DB=assettracker

# Auth — CRITICAL: set these
BETTER_AUTH_URL=https://assets.yourclient.com
BETTER_AUTH_SECRET=<output from openssl rand -base64 32>

# Encryption — REQUIRED in production
ENCRYPTION_KEY=<output from openssl rand -hex 32>

# Cron security
CRON_SECRET=<output from openssl rand -hex 16>

# Nothing to set for a self-hosted install: without CONTROL_PLANE_SECRET the
# deployment follows the self-hosted policy for limits and features.
# CONTROL_PLANE_SECRET switches on cloud mode (hosted service only).

# Public sign-up (/register) is closed by default. Do NOT set this for a
# single-organization install; it is only for multi-tenant SaaS deployments.
# ALLOW_PUBLIC_SIGNUP=true

# Email (optional — can configure later via Admin Settings UI)
# EMAIL_PROVIDER=brevo
# BREVO_API_KEY=your_key
# EMAIL_FROM=noreply@yourclient.com
# EMAIL_FROM_NAME=Asset Tracker
```

### Step 3: Build and Start

```bash
# Start with bundled PostgreSQL database
docker compose --profile with-db up -d --build

# Wait for database to be healthy (~10 seconds)
docker compose logs -f db  # Ctrl+C when you see "ready to accept connections"
```

### Step 4: Initialize Database

```bash
# Run Prisma migrations to create all tables
docker compose exec app npx prisma migrate deploy

# Create the first admin user (interactive prompt)
docker compose exec app node scripts/create-admin.mjs
```

### Step 5: Reverse Proxy with HTTPS (Caddy)

Install Caddy for automatic HTTPS:

```bash
sudo apt install -y caddy
```

Edit `/etc/caddy/Caddyfile`:

```
assets.yourclient.com {
    reverse_proxy localhost:3000
}
```

```bash
sudo systemctl restart caddy
```

Caddy automatically provisions Let's Encrypt certificates. Make sure your DNS A record points to the VPS IP.

### Step 6: Verify

1. Open `https://assets.yourclient.com` — should show the login page (the app has no landing page)
2. Log in with the admin credentials you created
3. Go to Admin Settings > Email to configure email if needed
4. Go to Admin Settings > General to set company name, etc.

### Optional: Using an External Database

If using Supabase/Neon instead of Docker Postgres:

```bash
# Start app only (no bundled database)
docker compose --profile app-only up -d --build
```

Set `DATABASE_URL` to your external database connection string in `.env`.

### Updating

```bash
cd assettTracker
git pull
docker compose --profile with-db up -d --build
docker compose exec app npx prisma migrate deploy
```

---

## Option B: Vercel

### Step 1: Create Vercel Account

Create a separate Vercel account for the client (or use a Vercel Team). Do NOT deploy from your personal account if the client should own it.

### Step 2: Database

Create a PostgreSQL database (Supabase or Neon recommended for Vercel):

**Supabase:**

1. Go to [supabase.com](https://supabase.com), create a project
2. Go to Settings > Database > Connection string > URI
3. Copy the connection string (use the "Transaction" pooler URL for Vercel)

### Step 3: Connect Repository

1. Fork the repo to a GitHub account the client's Vercel can access (or add it as a private repo connection)
2. In Vercel: New Project > Import from GitHub > select the repo
3. Framework preset: **Next.js** (auto-detected)
4. Root directory: `.` (default)

### Step 4: Environment Variables

In Vercel Project Settings > Environment Variables, add:

| Variable             | Value                                   | Environment |
| -------------------- | --------------------------------------- | ----------- |
| `DATABASE_URL`       | `postgresql://...` (from Supabase/Neon) | Production  |
| `BETTER_AUTH_URL`    | `https://assets.yourclient.com`         | Production  |
| `BETTER_AUTH_SECRET` | `<openssl rand -base64 32>`             | Production  |
| `ENCRYPTION_KEY`     | `<openssl rand -hex 32>`                | Production  |
| `CRON_SECRET`        | `<openssl rand -hex 16>`                | Production  |

Public sign-up is closed by default. Leave `ALLOW_PUBLIC_SIGNUP` unset unless you intend to let anyone create an organization at `/register` (SaaS).

Optional email vars:

| Variable          | Value                    | Environment |
| ----------------- | ------------------------ | ----------- |
| `EMAIL_PROVIDER`  | `brevo`                  | Production  |
| `BREVO_API_KEY`   | `your_key`               | Production  |
| `EMAIL_FROM`      | `noreply@yourclient.com` | Production  |
| `EMAIL_FROM_NAME` | `Asset Tracker`          | Production  |

### Step 5: Preview Builds Warning

**Important:** Since v0.10.0 the build command runs `prisma migrate deploy` only when `VERCEL_ENV=production`; Preview builds compile against whatever schema the preview database already has, so a preview of a branch that adds columns will fail on those pages until it is merged and released. Preview environments should still have their own `DATABASE_URL` (never share the production database): before v0.10.0 a preview build of a column-dropping migration was applied to production this way. Additionally, set `DB_SCHEMA=public` if using the public schema instead of the default `assettool` schema.

### Step 6: Deploy

Click "Deploy". After the first deployment:

```bash
# Run migrations against the production database (from your local machine)
DATABASE_URL="postgresql://..." npx prisma migrate deploy

# Create admin user
DATABASE_URL="postgresql://..." node scripts/create-admin.mjs
```

Or use Vercel's build command override to run migrations automatically. In Vercel Settings > General > Build Command:

```
npx prisma migrate deploy && next build
```

### Step 7: Custom Domain

In Vercel Project Settings > Domains:

1. Add `assets.yourclient.com`
2. Add the DNS records Vercel shows you (CNAME or A record)
3. HTTPS is automatic

### Step 8: Cron Jobs (Optional)

For automated notifications (license expiry, maintenance due, low stock alerts), add to `vercel.json`:

```json
{
  "crons": [
    {
      "path": "/api/cron/notifications",
      "schedule": "0 9 * * *"
    },
    {
      "path": "/api/cron/sessions",
      "schedule": "0 */6 * * *"
    },
    {
      "path": "/api/cron/workflows",
      "schedule": "*/15 * * * *"
    }
  ]
}
```

Vercel Cron automatically sends the `CRON_SECRET` as the Bearer token.

**For VPS**, use system cron:

```bash
crontab -e
```

```
# Daily notifications at 9 AM
0 9 * * * curl -s -H "Authorization: Bearer YOUR_CRON_SECRET" https://assets.yourclient.com/api/cron/notifications

# Clean expired sessions every 6 hours
0 */6 * * * curl -s -H "Authorization: Bearer YOUR_CRON_SECRET" https://assets.yourclient.com/api/cron/sessions

# Process workflows every 15 minutes
*/15 * * * * curl -s -H "Authorization: Bearer YOUR_CRON_SECRET" https://assets.yourclient.com/api/cron/workflows
```

---

## Post-Deployment Checklist

- [ ] Can access the app at the custom domain with HTTPS
- [ ] Can log in with admin credentials
- [ ] Admin Settings > General — set company name and defaults
- [ ] Admin Settings > Email — configure or verify email provider
- [ ] Send a test email from Admin Settings > Email
- [ ] Create initial asset categories, locations, status types
- [ ] Create additional user accounts as needed
- [ ] Verify cron jobs are running (check audit logs after 24h)
- [ ] Take a database backup

## Backups (VPS)

```bash
# Manual backup
docker compose exec db pg_dump -U assettracker assettracker > backup_$(date +%Y%m%d).sql

# Automated daily backup (add to crontab)
0 2 * * * cd /path/to/assettTracker && docker compose exec -T db pg_dump -U assettracker assettracker | gzip > /backups/assettracker_$(date +\%Y\%m\%d).sql.gz
```

## Troubleshooting

**App won't start:**

```bash
docker compose logs app          # Check app logs
docker compose logs db           # Check database logs
docker compose exec app npx prisma migrate status  # Check migration state
```

**"no matching decryption secret" error:**
The `BETTER_AUTH_SECRET` changed. Users need to clear cookies / log in again. Because it also encrypts TOTP secrets and backup codes, every MFA enrolment is invalidated and users must set up MFA again.

**Email not sending:**
Check Admin Settings > Email for env config status. Send a test email. Check logs:

```bash
docker compose logs app | grep "email"
```

## Marketing site and the app

The app serves no marketing pages: `/` sends signed-in users to the dashboard and everyone else to the sign-in page, and `robots.txt` disallows all crawling. Public pages (landing, pricing, terms, privacy) belong on a separate marketing site, for example at `https://<domain>` with the app at `https://app.<domain>`.

1. Set `BETTER_AUTH_URL=https://app.<domain>` for the app.
2. Optionally set `NEXT_PUBLIC_MARKETING_URL=https://<domain>` (a bare origin, `https` in production). The sign-in and register pages then link to `/terms` and `/privacy` on that origin; without it they show no legal links.
3. Re-point everything machine-to-machine at the app host: OAuth/SSO redirect URIs at the identity providers, the SCIM base URL configured at IdPs, the Stripe webhook URL, outbound webhook/API-key integrations, and Intune/MDM callbacks.

## Cloud mode (hosted service operator)

Self-hosted installs skip this section: without `CONTROL_PLANE_SECRET` organization status, features and limits come from the self-hosted policy and stored plan values are ignored.

With `CONTROL_PLANE_SECRET` set, the app runs in cloud mode and works with a separate control plane:

- **Configuration:** `CONTROL_PLANE_SECRET` (32+ characters), `NEW_ORG_ENTITLEMENTS` (what a new organization gets), `SUPER_ADMIN_EMAILS` (at least one address), optional `CONTROL_PLANE_WEBHOOK_URL` and `BILLING_URL`. The production build and the server refuse to start with an incomplete configuration. Run `scripts/set-deployment-mode.ts` once against the hosted database so that a server without the secret refuses to start on it.
- **Internal API** (`/api/internal/orgs/...`): list organizations, push entitlements, suspend, lock and reactivate, authenticated with the shared secret (and `CONTROL_PLANE_SECRET_PREVIOUS` during a rotation). It answers 404 outside cloud mode. The app's rate limiter sits in front of it, so the control plane must retry on 429. There is no create endpoint: organizations are created in the app (Admin > Settings > Organizations) or by registration.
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
