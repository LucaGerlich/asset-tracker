# Contributing

Asset Tracker is source-available under [FSL-1.1-MIT](LICENSE). Contributions are made under
the same license.

## Local setup

Follow [Development in the README](README.md#development). Use a local PostgreSQL database
that you can throw away. Never point `.env` at a database that someone else uses.

Create your first administrator on the `/setup` page.

> **Warning:** `bun run build` and `npm run build` run `prisma migrate deploy` against
> `DATABASE_URL`. To check that the app builds, use `bunx next build`.

`node prisma/set-schema.mjs` rewrites tracked files in `prisma/` to your `DB_SCHEMA`. Do not
commit those changes. If you plan to change the database schema, set `DB_SCHEMA=public` and
end `DATABASE_URL` with `?schema=public` instead. Then nothing is rewritten.

## Checks

```bash
bun run lint          # ESLint
bun run lint:design   # design rules
bunx tsc --noEmit     # type check
bun run test          # unit and route tests (Vitest)
```

CI runs on pushes and pull requests for `master`, `main` and `development`:

| Job        | What it runs                                                             |
| ---------- | ------------------------------------------------------------------------ |
| Lint       | `bun run lint`, `bun run lint:design`                                    |
| Type Check | `prisma generate`, `tsc --noEmit`, a bundle check of some `scripts/`     |
| Unit Tests | `prisma migrate deploy` and `test:unit:coverage` on a throwaway database |
| Build      | `bun run build` on a throwaway database                                  |

The end-to-end job is switched off in CI.

Git hooks (Husky) run Prettier and ESLint on staged files, and commitlint on the message.

### Tests

- Tests that need a database are skipped unless `DATABASE_URL` is exported in your shell.
  `bun run test` does not read `.env`. Some of these tests write data, and the destructive
  ones also need `ALLOW_DESTRUCTIVE_DB_TESTS=1`. Export only a throwaway database, with a
  matching `DB_SCHEMA`.
- Use `bun run test`, not `bun test`. Bun's own runner loads `.env`.
- `bun run test:e2e` (Playwright) starts the dev server, or reuses one on port 3000, so it
  uses the database in `.env`. Signed-in projects need `TEST_USERNAME` and `TEST_PASSWORD`.
  For public pages only, run `bunx playwright test --project=public`.

## Branches, commits and versions

- Branch from `development` and open the pull request into `development`. A pull request from
  `development` to `master` is a release. See [Environments](docs/ENVIRONMENTS.md).
- Write [conventional commits](https://www.conventionalcommits.org/) in English:
  `feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`. Keep each commit small. Release
  notes only pick up types without a scope (`fix:`, not `fix(api):`).
- Add your change to [CHANGELOG.md](CHANGELOG.md) under `[Unreleased]`.
- The version in `package.json` is bumped when a change ships. The sidebar shows it, and a
  push to `master` creates the tag `v<version>`.

## Writing an API route

Routes live in `src/app/api/**/route.ts`. This handler compiles as written:

```ts
import { type NextRequest, NextResponse } from "next/server";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, createAuditLog } from "@/lib/audit-log";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import prisma from "@/lib/prisma";
import { createManufacturerSchema } from "@/lib/validation";

export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAdmin();
    await requireWritableOrg(user);
    // Gated features only: await requireFeature(user, "custom_fields");

    const organizationId = user.organizationId;
    if (!organizationId) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const parsed = createManufacturerSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.issues },
        { status: 400 },
      );
    }

    const created = await prisma.manufacturer.create({
      data: {
        manufacturername: parsed.data.manufacturername,
        creation_date: new Date(),
        organizationId,
      },
    });

    await createAuditLog({
      userId: user.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.MANUFACTURER,
      entityId: created.manufacturerid,
      details: { manufacturername: created.manufacturername },
    });
    invalidateCacheByPrefix("manufacturers").catch(() => {});

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("POST /api/manufacturer error", { error });
    return NextResponse.json(
      { error: "Failed to create manufacturer" },
      { status: 500 },
    );
  }
}
```

### Guards

All guards are in `src/lib/api-auth.ts`. Use them instead of `auth.api.getSession`.

| Guard                           | Use it for                                                                                          |
| ------------------------------- | --------------------------------------------------------------------------------------------------- |
| `requireNotDemoMode()`          | First line of a mutation. It returns a response; return it.                                         |
| `requireApiAuth()`              | Any signed-in user. Refuses API keys.                                                               |
| `requirePermission(a, b, ...)`  | Role-based access, any of the listed permissions. Admins pass. The only guard that admits API keys. |
| `requireApiAdmin()`             | Organization administrators. No API keys.                                                           |
| `requireSuperAdmin()`           | Platform settings that affect every organization.                                                   |
| `requireApiCanRequest()`        | Users who may request items, and administrators.                                                    |
| `requireWritableOrg(user)`      | Every mutating handler, after the auth guard.                                                       |
| `requireFeature(user, feature)` | Gated features, after the auth guard.                                                               |

`getAuthUser()` only identifies the caller. It does not check that the organization is
locked. Permissions are listed in `src/lib/rbac.ts`, gated features in
`src/lib/entitlements-shared.ts`. Plan limits on assets and users are in
`src/lib/tenant-limits.ts` (`withCapacity` and related helpers).

### Rules

- **Organization scoping.** Take `organizationId` from the user the guard returned, never
  from the request body. Stop early when it is missing. Do not copy `organizationId ?? null`
  or `scopeToOrganization` from older routes. A record of another organization answers 404.
  Check IDs in the body with the helpers in `src/lib/org-references.ts`. More in
  [Tenant isolation](docs/SECURITY_GUIDE.md).
- **Validation.** Use a Zod schema from `src/lib/validation.ts`.
- **Errors.** Call `apiErrorResponse(error)` first in `catch`. It maps guard denials, broken
  JSON and input the database rejects, and returns `null` for everything else. Handle your
  own 404 and 409 cases. Never send `error.message` of a database or library error.
- **Audit.** Record every change with `createAuditLog`, or `createAuditLogWithDiff` for
  updates.
- **Cache.** Invalidate after a write. Keys often carry a suffix, so use
  `invalidateCacheByPrefix`.
- **Webhooks.** Pass the acting organization to `triggerWebhook`.
- **Lists.** `src/lib/pagination.ts` has the pagination helpers.

`src/app/api/__tests__/route-conventions.test.ts` fails when a route calls a throwing guard
without `apiErrorResponse`, or has fewer `requireWritableOrg` calls than mutating exports.
It counts per file, so check each handler yourself. Routes that must work for a locked
organization are on an allow-list in that test.

SCIM, `api/internal/*` and `api/cron/*` authenticate with their own tokens and secrets.

Server pages use `requirePageAccess` and `pageFeatureState` from `src/lib/page-guards.ts`.

## Where authentication lives

| File                                       | Content                                               |
| ------------------------------------------ | ----------------------------------------------------- |
| `src/lib/auth-server.ts`                   | BetterAuth configuration (`@/lib/auth` re-exports it) |
| `src/lib/auth-client.ts`                   | `useSession`, `signIn`, `signOut`                     |
| `src/app/api/auth/[...all]/route.ts`       | BetterAuth endpoints                                  |
| `src/lib/api-auth.ts`                      | API route guards                                      |
| `src/lib/auth-guards.ts`, `page-guards.ts` | Server component guards                               |
| `src/proxy.ts`                             | CSP, rate limiting, redirects                         |

`src/proxy.ts` does not authorize requests. It checks for a session cookie and redirects
members of a locked organization. Authorization happens in the guards.

## Database migrations

There is one schema, `prisma/schema.prisma`. Committed files use the `public` schema.

1. If `set-schema.mjs` rewrote `prisma/` for you, run `git restore prisma/` before you edit
   the schema.
2. Use a throwaway database with `DB_SCHEMA=public` and `?schema=public`.
3. Run `bunx prisma migrate dev --name <name>`, then `bunx prisma generate`.
4. In hand-written SQL, use `"public"."table"` or unqualified names, so that `set-schema.mjs`
   can rewrite them.

Migrations are applied by the production build on Vercel, by the `migrate` service in Docker
Compose and by `bun run build`. See the
[database migration guide](docs/DATABASE_MIGRATION_GUIDE.md).

## Environment variables

Add new variables to `.env.example`. Required ones also go into `src/lib/env-validation.ts`.

## UI

Follow the [design language](docs/DESIGN.md). `bun run lint:design` enforces part of it.
