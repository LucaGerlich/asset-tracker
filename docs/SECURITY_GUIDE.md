# Tenant isolation

How organizations are kept apart. New code must follow these rules. Tracked follow-ups are
in [TECHNICAL_DEBT.md](../TECHNICAL_DEBT.md). How to write a route is in
[CONTRIBUTING.md](../CONTRIBUTING.md#writing-an-api-route).

## Deployment mode

`CONTROL_PLANE_SECRET` switches on cloud mode. Without it the installation is self-hosted:
every organization is always `active`, has every feature and no limits, and stored status,
lock and entitlement values are ignored.

Cloud mode fails closed. A production server refuses to start when its database is marked
as a cloud deployment (`system_settings`, `deployment.mode`) and the secret is missing. A
marker that cannot be read does not stop the server. A production server also refuses to
start when required variables are missing or invalid, or `BETTER_AUTH_SECRET` or
`CRON_SECRET` still holds an example value.

## Organization status (cloud mode)

`src/lib/org-suspension.ts` derives the status from the organization row.

| Status       | When                                                                  | Effect                                                       |
| ------------ | --------------------------------------------------------------------- | ------------------------------------------------------------ |
| `active`     | none of the below                                                     | normal                                                       |
| `read_only`  | `suspendedAt` within the last 14 days                                 | reads work; writes answer 403 `org_read_only`                |
| `locked_out` | `lockedAt` set, `isActive` false, or `suspendedAt` older than 14 days | API answers 403 `org_locked`; pages redirect to `/suspended` |

`isActive` is the operator's switch. `suspendedAt` is written by the control plane's internal
API and by the legacy Stripe webhook. `lockedAt` is written only by the internal API.

Where the status is enforced:

- **API:** the guards in `src/lib/api-auth.ts` load status and entitlements together with the
  user. Do not authorize a route with `auth.api.getSession` alone. The invite-accept and
  change-password routes call it on purpose.
- **Writes:** every mutating handler calls `requireWritableOrg(user)`. A test
  (`route-conventions.test.ts`) checks this and holds the list of exceptions, such as sign-in
  flows, own preferences, billing and the internal API.
- **Pages:** `src/proxy.ts` sends members of a locked organization to `/suspended`.
- **SCIM:** `authenticateScim` answers 403 for a locked organization, for writes in a
  read-only one, and without the `scim` entitlement.
- **Billing:** the billing portal, checkout and handoff routes stay usable, so that a
  suspended administrator can pay.

## Typed denials

Guards throw `UnauthorizedError` (401) or `ForbiddenError` (403, with a `code`) from
`src/lib/errors.ts`. A route's `catch` calls `apiErrorResponse(error)` first. It also answers
400 for malformed JSON and input the database rejects, and returns `null` for everything
else. Codes: `org_locked`, `org_read_only`, `not_admin`, `not_super_admin`,
`insufficient_permission`, `api_key_scope`, `request_permission`, `feature_not_entitled`,
`limit_reached`, `organization_required`, `session_required`, `bad_origin`, `unauthorized`.
Clients, including the offline queue, rely on `code`.

## API keys

- Keys start with `at_live_`, are shown once and are stored as bcrypt hashes.
- A request that carries a key is handled entirely as that key, even when a session cookie is
  sent along. Resolve the caller only through the guards and `getOrganizationContext`, never
  from the cookie directly, so that permissions and organization belong to the same user.
- They work only on routes guarded by `requirePermission`.
- A key can do what its scopes **and** its owner's current permissions both allow. It never
  acts as an administrator.
- The organization needs the `api_keys` entitlement each time the key is used.
- The `authorization` header is honored only under `/api`.

## Platform (super-admin) boundary

`isSuperAdmin` in `src/lib/super-admin.ts` is the only check. It fails closed.

- `SUPER_ADMIN_EMAILS` set: the user's stored email must be listed and held by exactly one
  user.
- `SUPER_ADMIN_EMAILS` unset, cloud mode: nobody.
- `SUPER_ADMIN_EMAILS` unset, self-hosted: only while there is at most one organization.

Settings that affect every organization are for super-admins only, including the single
audit log retention value. Settings updates accept a list of known keys, and a masked
placeholder is never stored.

New code that writes `user.email` must call `assertEmailAssignable`
(`src/lib/email-ownership.ts`). It normalizes the address, refuses one that another user
holds, and refuses a super-admin address unless the caller is a super-admin.

## Sign-up and invites

- Public sign-up is closed unless `ALLOW_PUBLIC_SIGNUP=true`. The first administrator of a
  self-hosted install is created on `/setup`.
- An invitation works only while it is pending and the organization is `active`.
- Its role belongs to the inviting organization or is global. The user limit is checked
  again on accept.
- An invitation never moves a user out of another organization (409). A user without an
  organization loses earlier roles and the department, then gets the invited role.

## Scoping rules for new code

- Scope every query on organization data with the caller's `organizationId`. A record of
  another organization answers 404. A caller without an organization gets nothing, so
  return before the query. Never write `...(orgId ? { organizationId: orgId } : {})`.
- Do not use `scopeToOrganization` where a missing organization must return nothing. It
  turns it into `organizationId: null`.
- A table without its own `organizationId` is scoped through its parent, for example audit
  logs through `user` and maintenance schedules through `asset`.
- Check every ID from the request body the same way (`src/lib/org-references.ts`). Never
  trust an `organizationId` from the body.
- Server-rendered pages follow the same rules.
- Pass the acting organization to `triggerWebhook`, `processWorkflowTrigger` and other
  fan-out.
- Never return a stored secret, even encrypted. Webhook responses carry `hasSecret`.
- Never put a database, upstream or library error message into a response.
- Do not add platform-wide tables for data that belongs to an organization.

## Network and browser boundaries

- **Client IP:** `TRUSTED_PROXY_HOPS` is the number of trusted proxies in front of the app
  (default 1, 0 ignores the header, maximum 10). The address is counted from the right of
  `X-Forwarded-For`. A shorter chain gives `unknown`.
- **Content Security Policy:** `src/proxy.ts` sets a per-request nonce with `strict-dynamic`
  (`src/lib/csp.ts`). Other security headers are set in `next.config.mjs`.
- **Storage endpoints:** a per-organization S3 endpoint must be a public `https` URL.
  `ALLOW_PRIVATE_STORAGE_ENDPOINTS=true` allows internal addresses on self-hosted installs.
  Cloud mode ignores it.
- **Outbound URLs:** new code that sends a request to a user-entered URL must check it with
  `validateOutboundUrl` (`src/lib/url-validation.ts`).
- **Webhooks:** redirects are not followed. The configured URL must be the final endpoint.

## Offline queue

The service worker (`public/sw.js`, `public/sw-queue-rules.js`) keeps a failed change for
replay only when that is safe.

- It never queues `/api/auth/*`, multipart bodies, routes that carry credentials or bodies
  with secret-looking fields, and stores only listed headers.
- Each entry carries the user's ID. Replay runs only for that user, and sign-out clears the
  queue.
- On replay, 2xx is synced; 401, 403, 409 and 422 are kept as blocked; 400 and 404 are
  dropped and reported. Server errors are retried on later passes and given up after three
  attempts. A 429 stops the pass and does not count.
