## Summary

<!-- Brief description of what this PR does and why -->

## Changes

-

## Related Issues

<!-- Link issues: Closes #123, Fixes #456 -->

## Screenshots

<!-- For UI changes, add before/after screenshots -->

## Review Checklist

### Author

- [ ] Self-reviewed the diff
- [ ] No console.logs, debug code, or TODOs left behind
- [ ] New or changed env vars are in `.env.example` (required ones also in `env-validation.ts`)
- [ ] Database changes have a migration, created against a local throwaway database
- [ ] No `bun run build` or `npm run build` against a shared database (they migrate it)
- [ ] CHANGELOG entry under `[Unreleased]`
- [ ] Version in `package.json` bumped, if this change ships on its own

### Checks

- [ ] `bun run lint`
- [ ] `bun run lint:design`
- [ ] `bunx tsc --noEmit`
- [ ] `bun run test`

### Functionality

- [ ] Tested locally (dev server)
- [ ] Edge cases handled (empty states, errors, loading)
- [ ] Works on mobile viewport

### Security

- [ ] No secrets or credentials in code
- [ ] User input is validated/sanitized
- [ ] API endpoints use the guards in `api-auth.ts`; mutations call `requireWritableOrg`
- [ ] Queries and IDs from the request are scoped to the caller's organization
- [ ] Errors go through `apiErrorResponse`; changes are written to the audit log
- [ ] No SQL injection, XSS, or CSRF vulnerabilities introduced

### Accessibility

- [ ] Interactive elements are keyboard accessible
- [ ] Images have alt text, icons have aria-labels
- [ ] Color is not the only indicator of state
