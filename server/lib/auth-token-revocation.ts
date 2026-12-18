// server/lib/auth-token-revocation.ts
/**
 * Signing out ends the session that signs out, for every copy of its token.
 *
 * Why this exists. ChefSire's access tokens are signed and live for seven days (`jwt-config.ts`). `POST /api/auth/logout` used to clear the
 * cookie and nothing else, so a copy of that token -- from another browser, a proxy log, malware, a shared machine's devtools -- kept working
 * until it expired, and "sign out" did not end it. `auth_version` (`auth-session.ts`) ends EVERY session of an account at once; that is the
 * right tool for a password change, but signing out of one browser should not sign the member out of their phone.
 *
 * So every token now carries a random `jti` (`issueAuthToken`), and signing out records that `jti` here. `checkSession` -- the one place
 * HTTP, the socket and the auth routes decide whether a token still counts -- refuses a token whose `jti` is recorded. A row is only needed
 * until the token it names would have expired anyway, and is purged after that.
 *
 * Tokens issued before `jti` existed cannot be named one by one. Signing out with one of those ends every session of the account instead
 * (`endSessionsAtVersion`), as a password change does. That is only reachable for seven days after deploy, and it fails safe: the copy dies.
 *
 * The table. Production gets it from the runtime DDL below (deploy does not push the schema); Drizzle declares it in
 * `shared/schema/domains/users-auth.ts`, and `server/migrations/20261218_auth_token_revocations.sql` mirrors it. The session lookup treats a
 * missing table as "nothing revoked", which is exactly true: the only writer creates the table before its first insert.
 */
import { sql } from "drizzle-orm";
import { db } from "../db";

let ensured: Promise<void> | null = null;

/** Create the table (once per process) before the first revocation is written. Idempotent, additive, no existing row changes. */
export function ensureAuthTokenRevocationsTable(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      try {
        await createTable();
      } catch (error) {
        // Two processes' first sign-outs creating it at once can collide on the catalog (23505); the loser finds it made. Once.
        if ((error as { code?: unknown })?.code !== "23505") throw error;
        await createTable();
      }
    })().catch((error) => {
      ensured = null; // a failed attempt is retried by the next sign-out, not remembered as done
      throw error;
    });
  }
  return ensured;
}

async function createTable(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS auth_token_revocations (
      jti varchar(64) PRIMARY KEY,
      user_id varchar NOT NULL,
      expires_at timestamp with time zone NOT NULL,
      revoked_at timestamp with time zone NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS auth_token_revocations_expires_at_idx ON auth_token_revocations (expires_at)`);
}

/** TEST ONLY: forget that the table was ensured, so a suite that drops it can watch it be created again. */
export function resetAuthTokenRevocationsEnsuredForTests(): void {
  ensured = null;
}

/**
 * Record that the token `jti` (issued to `userId`, expiring at `expiresAtMs`) is signed out. Idempotent: signing out twice is one row.
 * Also purges rows whose token has expired, since an expired token is refused by its signature check and needs no row.
 */
export async function revokeAuthToken(jti: string, userId: string, expiresAtMs: number): Promise<void> {
  const insert = () => db.execute(sql`
    INSERT INTO auth_token_revocations (jti, user_id, expires_at)
    VALUES (${jti}, ${userId}, to_timestamp(${expiresAtMs / 1000}))
    ON CONFLICT (jti) DO NOTHING
  `);
  await ensureAuthTokenRevocationsTable();
  try {
    await insert();
  } catch (error) {
    // The table went away after this process created it (a stray push, a manual drop). Make it again rather than 503 every sign-out
    // until a restart. (While it is missing, nothing is revoked -- which is why the purge, not a drop, is how rows leave.)
    if ((error as { code?: unknown })?.code !== "42P01") throw error;
    ensured = null;
    await ensureAuthTokenRevocationsTable();
    await insert();
  }
  try {
    await db.execute(sql`DELETE FROM auth_token_revocations WHERE expires_at < now() - interval '1 hour'`);
  } catch (error) {
    // Housekeeping only: a failed purge leaves dead rows, never a live token.
    console.error("[auth] could not purge expired token revocations:", (error as Error)?.message);
  }
}

/**
 * Sign-out for a token minted before `jti` existed: end every session of the account, as a password change does. A compare-and-swap on
 * the token's own version, so a sign-out never bumps past something else that already ended the session (and does nothing if it did).
 * Returns whether this call ended them.
 */
export async function endSessionsAtVersion(userId: string, tokenAuthVersion: number): Promise<boolean> {
  const result = await db.execute(sql`
    UPDATE users SET auth_version = auth_version + 1
    WHERE id = ${userId} AND auth_version = ${tokenAuthVersion}
    RETURNING id
  `);
  return ((result as unknown as { rows?: unknown[] }).rows?.length ?? 0) > 0;
}
