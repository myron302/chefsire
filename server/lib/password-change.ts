// server/lib/password-change.ts
/**
 * Replacing a member's password, and ending every session issued against the old one.
 *
 * A session token is issued against an account's credentials. When a member changes their password -- the one thing a
 * member can do when they suspect someone else is signed in as them -- a token issued against the OLD password must stop
 * working. `users.auth_version` is the switch for that (see `auth-session.ts`): every token carries the version it was issued
 * at, and `checkSession` refuses any token whose version is not the account's current one. So the password and the version
 * change in ONE statement: there is no instant at which the new password is in force and an old token still is.
 *
 * The write is also a compare-and-swap, on two things the caller's request was checked against:
 *  - the hash the caller proved knowledge of. Two changes racing from two devices cannot both win: the second finds the hash
 *    it verified against already gone, and is refused rather than silently overwriting the first.
 *  - the auth version of the token the request came with. Anything that ends sessions between the session check and this
 *    write (a suspension, a reclamation, another password change) bumps the version, and this write must not bump past it
 *    and hand the caller a fresh token at the new version. Without this, a change in flight when a staff member suspended
 *    the account would come back with a working session for the suspended account.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { users } from "../../shared/schema";
import type { PasswordHash } from "./password-hash";

export type ReplacedPassword = { id: string; email: string | null; username: string | null; authVersion: number };

/**
 * Sets `newHash` as the account's password and bumps `auth_version`, but only if the stored hash is still `verifiedHash`
 * and the stored version is still the caller's token's. Returns the account's new identity claims (for re-issuing the
 * caller's own token), or `null` if either had changed in the meantime (nothing is written).
 */
export async function replacePasswordEndingSessions(
  userId: string,
  verifiedHash: string,
  tokenAuthVersion: number,
  newHash: PasswordHash,
): Promise<ReplacedPassword | null> {
  const [row] = await db
    .update(users)
    .set({
      password: newHash,
      // Every token issued before this statement dies with it.
      authVersion: sql`${users.authVersion} + 1`,
    })
    .where(and(eq(users.id, userId), eq(users.password, verifiedHash), eq(users.authVersion, tokenAuthVersion)))
    .returning({ id: users.id, email: users.email, username: users.username, authVersion: users.authVersion });
  return row ?? null;
}
