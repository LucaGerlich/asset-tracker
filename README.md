<div align="center">

# Asset Tracker

**Source-available IT asset management for teams of any size. Free to self-host.**

Track hardware, software licences, consumables, and accessories — with role-based access, audit logging, SSO, and integrations built in.

[![License](https://img.shields.io/badge/license-FSL--1.1--MIT-blue.svg)](LICENSE)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Prisma](https://img.shields.io/badge/Prisma-7-2D3748?logo=prisma)](https://www.prisma.io/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16+-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)

[Features](#features) · [Quick Start](#quick-start) · [Deployment](#deployment) · [Configuration](#configuration) · [Contributing](#contributing)

</div>

---

## Features

<table>
<tr>
<td width="50%" valign="top">

### Asset Management

- Full lifecycle tracking (procure, deploy, maintain, retire)
- Check-out / check-in with audit trail and history
- Reservations with admin approval workflow and email notifications
- File attachments with image gallery and thumbnails
- QR code generation, printing, and scanning with action panel
- Custom fields per asset category
- Depreciation tracking and warranty alerts
- Bulk import (CSV) for assets, accessories, consumables, licences, users, and locations
- List filters and saved views
- Request and return flow, temporary access, kits and audit campaigns

</td>
<td width="50%" valign="top">

### Users & Access Control

- Granular role-based permissions
- Multi-tenancy with organization and department scoping
- Role-based dashboard (admin stats vs. user "My Assets" view)
- Microsoft Entra ID (Azure AD) sign-in
- LDAP / Active Directory authentication
- MFA / 2FA with TOTP and backup codes
- Deactivate and reactivate users, optional idle logout
- API keys limited by permission
- Per-user preferences (date, number, currency formats)

</td>
</tr>
<tr>
<td valign="top">

### Inventory

- **Licences** — seat assignment, compliance monitoring, expiry tracking
- **Accessories** — check-out tracking with quantity management
- **Consumables** — stock levels with reorder alerts and stock alert system
- **Components** — categorized tracking and assignment

</td>
<td valign="top">

### Ticketing & Workflows

- Built-in ticket system with Kanban board
- In-app notification bell and email for tickets, approvals, assignments, low stock, overdue returns and expiring licences
- Automation rules (trigger + 5 action types)
- Recurring maintenance scheduling with auto-calculated next due dates
- Request and approval flows with admin email notifications

</td>
</tr>
<tr>
<td valign="top">

### Integrations

- **Slack & Microsoft Teams** notifications
- **Webhooks** — HMAC-signed with retry and delivery logs
- **Freshdesk** ticket sync
- **Microsoft Intune** device sync
- **Email** — Brevo, SendGrid, Mailgun, Postmark, SES
- **SCIM** — user provisioning (RFC 7644 compliant)

</td>
<td valign="top">

### Security & Compliance

- AES-256-GCM encryption at rest
- Organization scoping across the API
- Audit logging with full entity diffs
- GDPR data retention enforcement (automated cron)
- Rate limiting and account lockout
- Referential integrity checks on delete operations
- CSP, HSTS, and security headers
- Input validation (Zod) on all write endpoints

</td>
</tr>
<tr>
<td valign="top">

### Dashboard & Reporting

- Drag-and-drop customizable widgets
- Dashboard widgets: stats, expiring licences, cost overview, recent activity, upcoming maintenance
- Charts: lifecycle, cost by category, asset age, location, maintenance, depreciation forecast
- CSV, Excel, and PDF export
- Scheduled reports, procurement and total cost of ownership
- Typeahead search with filterable URLs

</td>
<td valign="top">

### Mobile & PWA

- Progressive Web App with install prompt
- Mobile-optimized navigation and tables
- QR scanning with asset detail action panel
- Responsive card views for all data tables

</td>
</tr>
</table>

---

## Tech Stack

| Layer      | Technology                                                                       |
| ---------- | -------------------------------------------------------------------------------- |
| Framework  | [Next.js 16](https://nextjs.org/) (App Router, Turbopack)                        |
| Language   | [TypeScript 6](https://www.typescriptlang.org/)                                  |
| Database   | [PostgreSQL](https://www.postgresql.org/) + [Prisma 7](https://www.prisma.io/)   |
| Auth       | [BetterAuth](https://www.better-auth.com/) — sessions, Microsoft sign-in, MFA    |
| UI         | [Tailwind CSS 4](https://tailwindcss.com/) + [shadcn/ui](https://ui.shadcn.com/) |
| Validation | [Zod](https://zod.dev/)                                                          |
| Charts     | [Recharts](https://recharts.org/)                                                |
| Monitoring | [Sentry](https://sentry.io/) / [Glitchtip](https://glitchtip.com/)               |
| Testing    | [Vitest](https://vitest.dev/) + [Playwright](https://playwright.dev/)            |
| Caching    | PostgreSQL UNLOGGED tables (serverless-safe)                                     |

---

## Quick Start

You need Docker with the Compose plugin.

```bash
git clone https://github.com/LucaGerlich/asset-tracker.git
cd asset-tracker
```

Then follow [Docker Compose in the deployment guide](docs/DEPLOYMENT.md#docker-compose).
It creates the `.env` file, starts PostgreSQL, applies the migrations and starts the app.
Open http://localhost:3000. The `/setup` wizard creates your organization and first administrator.

### Development

You need Node.js 22, [Bun 1](https://bun.sh/) and a local PostgreSQL 16 database that you can throw away.

```bash
bun install
cp .env.example .env
```

Set `DATABASE_URL` (ending in `?schema=assettool`), `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`,
`ENCRYPTION_KEY` and `CRON_SECRET` in `.env`, then:

```bash
node prisma/set-schema.mjs
bunx prisma generate
bunx prisma migrate deploy
bun run dev
```

`set-schema.mjs` rewrites files in `prisma/` to your `DB_SCHEMA` (default `assettool`). Do not commit those changes.

> **Warning:** `npm run build` and `bun run build` run `prisma migrate deploy` against `DATABASE_URL`.
> To check that the app builds, use `npx next build`.

---

## Deployment

See the [deployment guide](docs/DEPLOYMENT.md) for Docker Compose, Vercel and bare-metal installs,
cron jobs, backups and updates.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/LucaGerlich/asset-tracker)

---

## Configuration

Configuration is done with environment variables. [`.env.example`](.env.example) lists all of them.

| Variable                                                                | Required         | Purpose                                    |
| ----------------------------------------------------------------------- | ---------------- | ------------------------------------------ |
| `DATABASE_URL`                                                          | Yes              | PostgreSQL connection string               |
| `BETTER_AUTH_URL`                                                       | Yes              | Public URL of the app                      |
| `BETTER_AUTH_SECRET`                                                    | Yes              | Signs sessions, at least 32 characters     |
| `ENCRYPTION_KEY`                                                        | Yes (production) | 64 hex characters, encrypts sensitive data |
| `CRON_SECRET`                                                           | Yes (production) | Protects the cron endpoints                |
| `DB_SCHEMA`                                                             | No               | PostgreSQL schema (default `assettool`)    |
| `EMAIL_PROVIDER`, provider key, `EMAIL_FROM`                            | No               | Outgoing email                             |
| `STORAGE_PROVIDER`, `STORAGE_*`                                         | No               | `local` (default), `s3` or `azure`         |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID` | No               | Microsoft sign-in                          |
| `SSO_DEFAULT_ORGANIZATION_ID`                                           | With Microsoft   | New Microsoft users join this organization |

A self-hosted install needs no plan or billing settings. `CONTROL_PLANE_SECRET` switches on cloud mode,
which is for the hosted service only (see [Cloud mode](docs/DEPLOYMENT.md#cloud-mode-hosted-service-operator)).

---

## Scripts

| Command               | Description                                                   |
| --------------------- | ------------------------------------------------------------- |
| `bun run dev`         | Start the dev server                                          |
| `bun run build`       | Production build. **Migrates the database in `DATABASE_URL`** |
| `bun run start`       | Start the production server                                   |
| `bun run lint`        | ESLint                                                        |
| `bun run lint:design` | Design rules (also checked in CI)                             |
| `bun run format`      | Prettier                                                      |
| `bun run test:unit`   | Unit tests (Vitest)                                           |
| `bun run test:e2e`    | End-to-end tests (Playwright)                                 |
| `bun run analyze`     | Bundle size analysis                                          |
| `bun run db:seed`     | Seed reference data (does not create an administrator)        |

`bun run create-admin` is for recovery only, when nobody can sign in as administrator.
The account it creates belongs to no organization. For a new install, use `/setup`.

---

## Demo data

`prisma/demo-seed.js` fills an instance with three demo tenants. Use it on a demo database only.

```bash
DATABASE_URL=postgresql://... DEMO_SEED_CONFIRM=yes node prisma/demo-seed.js
```

It prints the target database, and it only deletes and recreates organizations whose slug starts
with `demo-`. The script lists the demo logins and the password (`DemoPass-2026!`, users such as
`admin@northwind.demo`).

---

## Documentation

- [Deployment guide](docs/DEPLOYMENT.md)
- [Database migration guide](docs/DATABASE_MIGRATION_GUIDE.md)
- [Environments and release flow](docs/ENVIRONMENTS.md)
- [Design language](docs/DESIGN.md)
- [Security guide](docs/SECURITY_GUIDE.md)
- [Technical debt](TECHNICAL_DEBT.md)
- [Changelog](CHANGELOG.md)

---

## Contributing

Contributions are welcome! Please:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/my-feature`)
3. Run linting and tests (`bun run lint && bun run test:unit`)
4. Commit with a conventional commit message
5. Open a Pull Request

This project uses [Husky](https://typicode.github.io/husky/) pre-commit hooks with Prettier, ESLint, and [commitlint](https://commitlint.js.org/).

---

## License

[Functional Source License 1.1, MIT Future License](LICENSE) (FSL-1.1-MIT).

- **Self-hosting is free, with every feature.** Run, modify and use Asset Tracker for your own organisation, for education or research, or as part of professional services for a client.
- **Not allowed:** offering Asset Tracker (or a substantially similar product built from it) to others as a competing commercial product or hosted service.
- **Every release becomes MIT two years after it is published.**

Releases up to and including v0.12.0 were published under the MIT license and remain available under it.

Copyright 2026 Luca Gerlich
