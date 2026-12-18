// The authentication lookup: the account row for a verified token's id, read through a bounded, read-only connection.
import { drizzle } from "drizzle-orm/neon-serverless";
import { eq } from "drizzle-orm";
import * as schema from "../../shared/schema";
import { runBoundedRead } from "./bounded-read";

/**
 * The account for `id`, or `undefined` if there is none -- or if `tokenId` names a token that was signed out (`auth-token-revocation.ts`).
 * Both reads share one bounded, read-only transaction, so a session check still costs one pool connection.
 */
export async function readSessionUserBounded(id: string, timeoutMs: number, tokenId?: string) {
  const { pool } = await import("../db");
  if (!pool) {
    throw Object.assign(new Error("Database not configured (set DATABASE_URL)."), { status: 503 });
  }
  return runBoundedRead(
    pool,
    async (client) => {
      const rows = await drizzle(client as never, { schema }).select().from(schema.users).where(eq(schema.users.id, id)).limit(1);
      const user = rows[0];
      if (!user || tokenId === undefined) return user;
      try {
        const revoked = await client.query(`SELECT 1 FROM auth_token_revocations WHERE jti = $1 LIMIT 1`, [tokenId]);
        return (revoked.rows?.length ?? 0) > 0 ? undefined : user;
      } catch (error) {
        // No table yet means no sign-out has ever been recorded: the only writer creates it before its first row. It is the last
        // statement in this transaction, so the aborted transaction is simply rolled back by the COMMIT. Anything else is a real failure.
        if ((error as { code?: unknown })?.code === "42P01") return user;
        throw error;
      }
    },
    { timeoutMs, label: "session lookup" },
  );
}
