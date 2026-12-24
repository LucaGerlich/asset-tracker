/**
 * BetterAuth server instance
 *
 * Central auth configuration.
 * Uses database-backed sessions with cookie caching.
 */

import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { twoFactor } from "better-auth/plugins/two-factor";
import {
  genericOAuth,
  microsoftEntraId,
} from "better-auth/plugins/generic-oauth";
import { nextCookies } from "better-auth/next-js";
import { createAuthMiddleware, APIError } from "better-auth/api";
import prisma from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { logger } from "@/lib/logger";
import { getClientIp } from "@/lib/client-ip";
import {
  formatLockoutMessage,
  isAccountLocked,
  recordSuccessfulLogin,
} from "@/lib/account-lockout";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { handleFailedSignIn } from "@/lib/failed-sign-in";
import {
  classifyTwoFactorCall,
  auditTwoFactorEvent,
} from "@/lib/auth-two-factor-audit";
import { checkRateLimit } from "@/lib/rate-limit";
import { resolveSsoUserData } from "@/lib/sso-provisioning";
import { announceSsoLogin } from "@/lib/sso-login-event";
import { USER_ADDITIONAL_FIELDS } from "@/lib/auth-user-fields";
import { getTrustedProviders } from "@/lib/auth-trusted-providers";
import {
  findUserByLoginIdentifier,
  lockoutKeyFor,
} from "@/lib/login-identifier";
import { mayUseAccount } from "@/lib/user-status";
import { isValidUsername, USERNAME_AT_SIGN_MESSAGE } from "@/lib/username";
import { parseDeviceName, parseBrowser } from "@/lib/session-tracking";
import {
  recordLoginAttempt,
  checkSuspiciousActivity,
  logSuspiciousActivity,
} from "@/lib/suspicious-activity";

/**
 * BetterAuth-specific Prisma client extension.
 *
 * BetterAuth's adapter factory has a bug: it overwrites the `id` field schema
 * in both transformInput and transformOutput, destroying any custom field name
 * mapping (e.g. `id: "userid"`). This extension works around the bug by
 * translating `id` ↔ `userid` at the Prisma query level for the user model.
 */
function translateIdToUserid(where: Record<string, unknown>) {
  if (!where || typeof where !== "object") return;
  if ("id" in where) {
    (where as Record<string, unknown>).userid = where.id;
    delete where.id;
  }
  for (const key of ["AND", "OR", "NOT"]) {
    const val = (where as Record<string, unknown>)[key];
    if (Array.isArray(val)) {
      val.forEach((clause: Record<string, unknown>) =>
        translateIdToUserid(clause),
      );
    } else if (val && typeof val === "object") {
      translateIdToUserid(val as Record<string, unknown>);
    }
  }
}

const authPrisma = prisma.$extends({
  result: {
    user: {
      id: {
        needs: { userid: true },
        compute(user: { userid: string }) {
          return user.userid;
        },
      },
    },
  },
  query: {
    user: {
      $allOperations({
        args,
        query,
      }: {
        args: Record<string, unknown>;
        query: Function;
      }) {
        if (args.where)
          translateIdToUserid(args.where as Record<string, unknown>);
        if (
          args.data &&
          typeof args.data === "object" &&
          "id" in (args.data as Record<string, unknown>)
        ) {
          const data = args.data as Record<string, unknown>;
          data.userid = data.id;
          delete data.id;
        }
        if (
          args.select &&
          typeof args.select === "object" &&
          "id" in (args.select as Record<string, unknown>)
        ) {
          const select = args.select as Record<string, unknown>;
          select.userid = select.id;
          delete select.id;
        }
        return query(args);
      },
    },
  },
});

/** Collect all Vercel-provided URLs so preview deployments are trusted. */
const vercelOrigins = [
  process.env.VERCEL_URL,
  process.env.VERCEL_BRANCH_URL,
  process.env.VERCEL_PROJECT_PRODUCTION_URL,
]
  .filter(Boolean)
  .map((h) => `https://${h}`);

type AuthHookContext = Parameters<
  Parameters<typeof createAuthMiddleware>[0]
>[0];

/** Stamp device info on the session that was just created for a login. */
async function enrichLatestSession(userId: string, userAgent: string | null) {
  const deviceName = `${parseDeviceName(userAgent)} - ${parseBrowser(userAgent)}`;
  try {
    const latestSession = await prisma.sessions.findFirst({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
    if (latestSession) {
      await prisma.sessions.update({
        where: { id: latestSession.id },
        data: { deviceName, lastActive: new Date() },
      });
    }
  } catch {
    // Non-critical — don't break login
  }
}

/**
 * Audit two-factor enrolment, removal and logins. The plugin's verify endpoints
 * serve both enrolment (request carries a session cookie) and login (request
 * carries only the two-factor cookie), so the cookie decides which it was.
 */
async function handleTwoFactorAfterHook(ctx: AuthHookContext) {
  const returned = ctx.context.returned as
    { user?: { id?: string } } | APIError | undefined;
  const failed = returned instanceof APIError;
  const returnedUserId = !failed ? returned?.user?.id : undefined;
  // Signed cookie value is "<token>.<signature>"; disable/generate-backup-codes
  // return no user, so resolve the caller from the session token.
  const sessionCookie = ctx.getCookie(
    ctx.context.authCookies.sessionToken.name,
  );
  const sessionToken = sessionCookie?.split(".")[0];
  const sessionUserId =
    ctx.context.session?.user?.id ??
    (sessionToken
      ? (
          await prisma.sessions.findUnique({
            where: { token: sessionToken },
            select: { userId: true },
          })
        )?.userId
      : undefined);
  const event = classifyTwoFactorCall({
    path: ctx.path,
    failed,
    hadSession: Boolean(sessionCookie),
    userId: sessionUserId ?? returnedUserId ?? null,
  });
  if (!event) return;
  await auditTwoFactorEvent(event);
  // Logins create a session; enable and disable rotate the current one.
  if (event.kind !== "backup_codes_regenerated") {
    await enrichLatestSession(
      event.userId,
      ctx.headers?.get("user-agent") || null,
    );
  }
}

function clientIpOf(headers: Headers | undefined): string {
  return headers ? getClientIp(headers) : "unknown";
}

export const auth = betterAuth({
  appName: "AssetTracker",
  baseURL: process.env.BETTER_AUTH_URL || vercelOrigins[0],
  basePath: "/api/auth",
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: [
    ...(process.env.BETTER_AUTH_URL ? [process.env.BETTER_AUTH_URL] : []),
    ...vercelOrigins,
  ],

  database: prismaAdapter(authPrisma, { provider: "postgresql" }),

  emailAndPassword: {
    enabled: true,
    // Sign-up goes through /api/auth/register (org creation, rate limiting,
    // ALLOW_PUBLIC_SIGNUP); BetterAuth's own endpoint stays off. The
    // /sign-up/email hook below remains as defence in depth.
    disableSignUp: true,
    minPasswordLength: 12,
    password: {
      async hash(password: string) {
        return bcrypt.hash(password, 12);
      },
      async verify({ hash, password }: { hash: string; password: string }) {
        return bcrypt.compare(password, hash);
      },
    },
    autoSignIn: true,
  },

  user: {
    modelName: "user",
    fields: {
      // Note: `id` is excluded from BetterAuth's fields type on purpose.
      // The id ↔ userid translation is handled by the authPrisma extension above.
      name: "firstname", // BetterAuth expects 'name', map to firstname
      email: "email",
      emailVerified: "emailVerified",
      image: "image",
      createdAt: "creation_date",
      updatedAt: "updatedAt",
    },
    additionalFields: USER_ADDITIONAL_FIELDS,
  },

  account: {
    accountLinking: {
      enabled: true,
      trustedProviders: getTrustedProviders(process.env.MICROSOFT_TENANT_ID),
    },
    modelName: "accounts",
    fields: {
      userId: "userId",
      accountId: "accountId",
      providerId: "providerId",
      accessToken: "accessToken",
      refreshToken: "refreshToken",
      accessTokenExpiresAt: "accessTokenExpiresAt",
      refreshTokenExpiresAt: "refreshTokenExpiresAt",
      scope: "scope",
      idToken: "idToken",
      password: "password",
      createdAt: "createdAt",
      updatedAt: "updatedAt",
    },
  },

  // Every page reads the session, and an office shares one address: with the
  // default limit all of them lost their menus after 100 page loads. Attempts
  // to sign in stay limited.
  rateLimit: { customRules: { "/get-session": false } },

  session: {
    modelName: "sessions",
    fields: {
      token: "token",
      userId: "userId",
      expiresAt: "expiresAt",
      ipAddress: "ipAddress",
      userAgent: "userAgent",
      createdAt: "createdAt",
      updatedAt: "updatedAt",
    },
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
    cookieCache: {
      enabled: true,
      // Short: a revoked session keeps working until its cached cookie expires.
      maxAge: 60,
    },
  },

  plugins: [
    twoFactor({
      issuer: "AssetTracker",
      // LDAP/SSO users have no credential account; local users still confirm
      // enrolment changes with their password.
      allowPasswordless: true,
      backupCodeOptions: { storeBackupCodes: "encrypted" },
    }),
    ...(process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET
      ? [
          genericOAuth({
            config: [
              {
                ...microsoftEntraId({
                  clientId: process.env.MICROSOFT_CLIENT_ID!,
                  clientSecret: process.env.MICROSOFT_CLIENT_SECRET!,
                  tenantId: process.env.MICROSOFT_TENANT_ID || "common",
                }),
                providerId: "microsoft",
                mapProfileToUser(profile) {
                  const givenName =
                    profile.given_name || profile.givenName || "";
                  const familyName =
                    profile.family_name || profile.surname || "";
                  // Fallback: split displayName if individual parts are missing
                  const displayName = profile.name || profile.displayName || "";
                  const firstName =
                    givenName || displayName.split(" ")[0] || "";
                  const lastName =
                    familyName ||
                    displayName.split(" ").slice(1).join(" ") ||
                    "";

                  return {
                    name: firstName,
                    lastname: lastName,
                    email:
                      profile.email ||
                      profile.mail ||
                      profile.preferred_username ||
                      "",
                    image: profile.picture || profile.photo || null,
                  };
                },
              },
            ],
          }),
        ]
      : []),
    // Note: To restrict to a specific Google Workspace domain, add:
    // authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?hd=yourdomain.com"
    // For multi-tenant SaaS, domain enforcement should be done post-login via organization settings.
    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? [
          genericOAuth({
            config: [
              {
                providerId: "google",
                clientId: process.env.GOOGLE_CLIENT_ID!,
                clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
                discoveryUrl:
                  "https://accounts.google.com/.well-known/openid-configuration",
                scopes: ["openid", "email", "profile"],
                mapProfileToUser(profile) {
                  return {
                    name:
                      profile.given_name || profile.name?.split(" ")[0] || "",
                    lastname:
                      profile.family_name ||
                      profile.name?.split(" ").slice(1).join(" ") ||
                      "",
                    email: profile.email || "",
                    image: profile.picture || null,
                  };
                },
              },
            ],
          }),
        ]
      : []),
    nextCookies(),
  ],

  advanced: {
    // BetterAuth's own address reads (sessions, its rate limiter) use the
    // x-client-ip header that the request proxy sets on /api/auth/ requests,
    // never the raw forwarding headers. App code uses getClientIp instead.
    ipAddress: {
      ipAddressHeaders: ["x-client-ip"],
    },
    database: {
      generateId: () => crypto.randomUUID(),
    },
  },

  databaseHooks: {
    // Covers every way of signing in that creates a session, not only the
    // password form below.
    session: {
      create: {
        async before(session) {
          const user = await prisma.user.findUnique({
            where: { userid: session.userId },
            select: { isActive: true, accessExpiresAt: true },
          });
          if (user && !mayUseAccount(user)) return false;
        },
        async after(session, ctx) {
          // Not awaited: a slow webhook must not hold up the sign-in.
          void announceSsoLogin(
            session.userId,
            ctx?.path,
            ctx?.params?.providerId,
          ).catch(() => {});
        },
      },
    },
    user: {
      create: {
        // OAuth sign-ups bypass /api/auth/register, so assign their org here.
        async before(user, ctx) {
          if (!ctx?.path.startsWith("/oauth2/callback/")) return;
          const providerId = String(ctx.params?.providerId ?? "");
          const data = await resolveSsoUserData(user, providerId);
          return data ? { data } : false;
        },
      },
    },
  },

  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // Block BetterAuth's built-in sign-up — all registration must go through
      // /api/auth/register which enforces org creation and rate limiting.
      if (ctx.path === "/sign-up/email") {
        throw new APIError("FORBIDDEN", {
          message: "Registration is not available via this endpoint",
        });
      }

      // A username containing "@" could shadow another user's email at login.
      if (ctx.path === "/update-user") {
        const username = (ctx.body as { username?: unknown } | undefined)
          ?.username;
        if (typeof username === "string" && !isValidUsername(username)) {
          throw new APIError("BAD_REQUEST", {
            message: USERNAME_AT_SIGN_MESSAGE,
          });
        }
        return;
      }

      if (ctx.path !== "/sign-in/email") return;

      const body = ctx.body as
        { email?: string; password?: string } | undefined;
      if (!body?.email) return;
      const rawIdentifier = body.email;

      // Cloudflare Turnstile verification (opt-in: only when secret key is configured)
      const turnstileSecret = process.env.TURNSTILE_SECRET_KEY;
      if (turnstileSecret) {
        const turnstileToken = ctx.headers?.get("x-turnstile-token") || "";
        if (!turnstileToken) {
          throw new APIError("FORBIDDEN", {
            message: "CAPTCHA verification required",
          });
        }

        const resolvedIp = clientIpOf(ctx.headers);
        const ip = resolvedIp === "unknown" ? undefined : resolvedIp;

        const verifyRes = await fetch(
          "https://challenges.cloudflare.com/turnstile/v0/siteverify",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              secret: turnstileSecret,
              response: turnstileToken,
              ...(ip && { remoteip: ip }),
            }),
          },
        );

        const verifyData = (await verifyRes.json()) as { success: boolean };
        if (!verifyData.success) {
          logger.securityEvent("Turnstile CAPTCHA verification failed", {
            identifier: rawIdentifier,
            ip: ip || "unknown",
          });
          throw new APIError("FORBIDDEN", {
            message: "CAPTCHA verification failed",
          });
        }
      }

      // Rate limit by IP
      const ip = clientIpOf(ctx.headers);
      const rl = await checkRateLimit(`login:${ip}`, {
        maxRequests: 10,
        windowMs: 15 * 60 * 1000,
      });
      if (!rl.success) {
        throw new APIError("TOO_MANY_REQUESTS", {
          message: "Too many login attempts. Please try again later.",
        });
      }

      // Look up user by email OR username
      const user = await findUserByLoginIdentifier(rawIdentifier, {
        userid: true,
        email: true,
        authProvider: true,
        username: true,
        isActive: true,
        accessExpiresAt: true,
      });

      // One key per account, whatever spelling was typed
      const lockoutKey = lockoutKeyFor(rawIdentifier, user);

      const lockStatus = await isAccountLocked(lockoutKey);
      if (lockStatus.locked) {
        logger.securityEvent("Login attempt on locked account", {
          identifier: lockoutKey,
        });
        throw new APIError("TOO_MANY_REQUESTS", {
          message: formatLockoutMessage(lockStatus.remainingMs ?? 0),
        });
      }

      if (user && !mayUseAccount(user)) {
        throw new APIError("UNAUTHORIZED", { message: "Invalid credentials" });
      }

      // If user was found by username, rewrite email so BetterAuth can find them
      if (user?.email && user.email !== rawIdentifier) {
        body.email = user.email;
      }

      if (user?.authProvider === "ldap" && body?.password) {
        const { authenticateUser: ldapAuth } = await import("@/lib/ldap");
        const ldapResult = await ldapAuth(
          user.username || rawIdentifier,
          body.password,
        );

        if (!ldapResult.success) {
          // Don't record here — after hook handles all failed attempt tracking
          throw new APIError("UNAUTHORIZED", {
            message: "Invalid credentials",
          });
        }

        // LDAP auth succeeded — sync password hash so BetterAuth can verify
        const hashedPassword = await bcrypt.hash(body.password, 12);
        await prisma.accounts.upsert({
          where: {
            providerId_accountId: {
              providerId: "credential",
              accountId: user.userid,
            },
          },
          update: { password: hashedPassword },
          create: {
            userId: user.userid,
            providerId: "credential",
            accountId: user.userid,
            password: hashedPassword,
          },
        });
      }

      // Migrate legacy users: create credential account from user.password if missing
      if (user && user.authProvider !== "ldap") {
        const fullUser = await prisma.user.findUnique({
          where: { userid: user.userid },
          select: { password: true },
        });

        if (fullUser?.password) {
          await prisma.accounts.upsert({
            where: {
              providerId_accountId: {
                providerId: "credential",
                accountId: user.userid,
              },
            },
            update: {},
            create: {
              userId: user.userid,
              providerId: "credential",
              accountId: user.userid,
              password: fullUser.password,
            },
          });
        }
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path.startsWith("/two-factor/")) {
        await handleTwoFactorAfterHook(ctx);
        return;
      }
      if (ctx.path !== "/sign-in/email") return;

      const body = ctx.body as { email?: string } | undefined;
      if (!body?.email) return;
      const identifier = body.email;

      // Check if login succeeded (session cookie was set)
      const setCookie = ctx.context.responseHeaders?.get("set-cookie");
      if (setCookie) {
        const user = await findUserByLoginIdentifier(identifier, {
          userid: true,
          email: true,
          username: true,
          twoFactorEnabled: true,
        });
        await recordSuccessfulLogin(lockoutKeyFor(identifier, user));

        // This hook runs before the twoFactor plugin's. For a 2FA user the
        // plugin deletes the session created here and answers with
        // twoFactorRedirect; the completed login is audited (and the session
        // enriched) in handleTwoFactorAfterHook once the second factor passes.
        if (user?.twoFactorEnabled) return;

        if (user) {
          await createAuditLog({
            userId: user.userid,
            action: AUDIT_ACTIONS.LOGIN,
            entity: AUDIT_ENTITIES.USER,
            entityId: user.userid,
            details: {
              username: user.username,
              method: "credentials",
            },
          });

          const ip = clientIpOf(ctx.headers);
          const userAgent = ctx.headers?.get("user-agent") || null;
          await enrichLatestSession(user.userid, userAgent);

          try {
            recordLoginAttempt(
              user.userid,
              ip || "unknown",
              userAgent || "unknown",
              true,
            );
            const suspiciousResult = checkSuspiciousActivity(
              user.userid,
              ip || "unknown",
              userAgent || "unknown",
            );
            logSuspiciousActivity(
              user.userid,
              ip || "unknown",
              userAgent || "unknown",
              suspiciousResult,
            );

            // Persist suspicious events to audit_logs
            if (suspiciousResult.suspicious) {
              await createAuditLog({
                userId: user.userid,
                action: AUDIT_ACTIONS.SECURITY_ALERT,
                entity: AUDIT_ENTITIES.USER,
                entityId: user.userid,
                details: {
                  type: "suspicious_login",
                  reasons: suspiciousResult.reasons,
                  ip: ip || "unknown",
                  userAgent: userAgent || "unknown",
                },
              });
            }
          } catch {
            // Non-critical — don't break login
          }
        }
      } else {
        // Login failed — single place for recording failed attempts
        await handleFailedSignIn(identifier, ctx.headers);
      }
    }),
  },
});

export type Session = typeof auth.$Infer.Session;
export type User = typeof auth.$Infer.Session.user;
