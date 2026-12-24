import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { after } from "next/server";
import { writesAssetEvents } from "@/lib/asset-event-writes";

// Determine SSL configuration based on environment
// For Supabase and other cloud providers, SSL is required
const isCloudDatabase =
  process.env.DATABASE_SSL === "true" ||
  process.env.DATABASE_URL?.includes("supabase") ||
  process.env.DATABASE_URL?.includes("pooler.supabase");

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isCloudDatabase ? { rejectUnauthorized: false } : false,
  // Serverless-optimized pool settings:
  // Keep pool small — each Vercel function gets its own pool,
  // so 50 concurrent invocations × max = total DB connections.
  max: process.env.NODE_ENV === "production" ? 3 : 10,
  idleTimeoutMillis: process.env.NODE_ENV === "production" ? 10_000 : 30_000,
  // Don't wait forever for a connection
  connectionTimeoutMillis: 5_000,
  // Prevent runaway queries
  statement_timeout: 30_000,
});

const adapter = new PrismaPg(pool);

/**
 * After the response, when every transaction of the request is committed.
 * Outside a request (scripts) there is nothing to hang on to; the daily job
 * takes what is left.
 */
function processAssetEventsLater() {
  try {
    after(async () => {
      const { dispatchAssetEvents } = await import("@/lib/asset-events");
      await dispatchAssetEvents();
    });
  } catch {
    // Not in a request.
  }
}

// The password hash is only ever read with an explicit select. Everything else
// that loads a user row or relation must not carry it.
// Typed as the plain client so helpers and transactions keep one client type.
const createClient = () =>
  new PrismaClient({
    adapter,
    omit: { user: { password: true } },
  }).$extends({
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          if (writesAssetEvents(model, operation, args)) {
            processAssetEventsLater();
          }
          return query(args);
        },
      },
    },
  }) as unknown as PrismaClient;

declare global {
  var prisma: PrismaClient | undefined;
}

let prisma: PrismaClient;

if (process.env.NODE_ENV === "production") {
  prisma = createClient();
} else {
  if (!globalThis.prisma) {
    globalThis.prisma = createClient();
  }
  prisma = globalThis.prisma;
}

export default prisma;
