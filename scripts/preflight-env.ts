/**
 * Production build preflight (SaaS boundary spec, section 6).
 *
 * Runs the same environment validation as server start-up, so a bad production
 * environment fails the build and never reaches the live site. vercel.json runs
 * it inside the production branch, before `prisma migrate deploy`:
 *
 *   bun scripts/preflight-env.ts
 *
 * It reads no database and writes nothing. Do not add it to the package.json
 * build script: CI and the Docker builder build without production secrets.
 *
 * NODE_ENV is forced to "production" before env-validation is imported.
 * ENV_CONFIG fixes ENCRYPTION_KEY.required when the module is evaluated, and
 * the https rules of the URL checks depend on it. Static imports are hoisted
 * above every statement, so the module has to be imported dynamically.
 * (Object.assign because Next's types declare NODE_ENV readonly.)
 */

async function main(): Promise<void> {
  Object.assign(process.env, { NODE_ENV: "production" });
  const { validateEnvironment } = await import("@/lib/env-validation");

  const { errors, warnings } = validateEnvironment();
  for (const warning of warnings) console.warn(`warning: ${warning}`);

  if (errors.length === 0) {
    console.log("Environment preflight passed.");
    return;
  }
  console.error("Environment preflight failed:");
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

export {};
