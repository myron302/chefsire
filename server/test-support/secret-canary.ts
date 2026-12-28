/**
 * Secrets every fixture member carries, and the check that no answer hands them out.
 *
 * Why this exists. #1906 found three public GETs that joined `users` and answered the whole row: each author's password hash, email and
 * phone, to anonymous callers. The member GET sweep's P3 now holds that line for reads. Writes answer too -- a created comment with its
 * author, an accepted follow request with the requester, an updated profile -- and P3 never sees those answers. This puts the same canary
 * under the write sweeps.
 *
 * How. `install` adds a trigger to the scratch database's `users` table, so EVERY member row -- the suite's own, the ones a case module
 * inserts for itself, and any the app writes (sign-up) -- gets, where none was given:
 *  - a password: a complete bcrypt-shaped value (`$2b$10$` and 53 of [./A-Za-z0-9], 60 characters, as #1906's Greptile review asked, so a
 *    serializer that recognises hashes by shape is caught too) with a searchable marker inside it;
 *  - a phone: `+1860555` and four digits from a sequence (E.164, and distinct, for production's check and unique index).
 * A value a fixture gives itself is kept, so a case that needs a known password or phone still has it; the hash check below matches any
 * bcrypt shape, not only the marker, so such a value is still watched.
 *
 * `scan(text, callerId)` names what an answer carried that it must not:
 *  - any password hash, whoever's it is -- the caller's own included: a hash never needs to leave the server;
 *  - any canary phone except the caller's own;
 *  - any `@test.invalid` email except the caller's own (every fixture's email is `<id>@test.invalid`).
 * The caller's own phone and email may be shown back to them (their settings page does).
 *
 * The trigger lives only in the scratch database each suite makes and drops.
 */
import type pg from "pg";

/** A complete bcrypt hash: `$2a$`/`$2b$`/`$2y$`, a two-digit cost, `$`, then 53 characters of the bcrypt alphabet. */
const BCRYPT = /\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}/;
const EMAIL = /[A-Za-z0-9._%+-]+@test\.invalid/g;
/** The canary phone however an answer formats it: +18605551234, 860-555-1234, (860) 555 1234. */
const PHONE = /860\D{0,2}555\D{0,1}(\d{4})/g;

export type SecretCanary = {
  /** The marker inside every canary hash. */
  marker: string;
  /** What `text` carried that the caller `callerId` (null for anonymous) must not see; empty when nothing. */
  scan(text: string, callerId: string | null): Promise<string[]>;
};

export async function installSecretCanary(pool: pg.Pool, tag: string): Promise<SecretCanary> {
  const marker = `pwcanary${tag.replace(/[^A-Za-z0-9]/g, "")}`;
  // The hash: `$2b$10$` + marker + an 8-digit row number, padded with A to 53 characters.
  const hashPrefix = `$2b$10$${marker}`;
  await pool.query(`CREATE SEQUENCE IF NOT EXISTS secret_canary_seq START 1 MAXVALUE 9999 CYCLE`);
  await pool.query(`CREATE OR REPLACE FUNCTION secret_canary_fill() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE n bigint;
    BEGIN
      IF NEW.password IS NULL OR NEW.phone IS NULL THEN
        n := nextval('secret_canary_seq');
        IF NEW.password IS NULL THEN
          NEW.password := rpad(${pgLiteral(hashPrefix)} || lpad(n::text, 8, '0'), 60, 'A');
        END IF;
        IF NEW.phone IS NULL THEN
          NEW.phone := '+1860555' || lpad(n::text, 4, '0');
        END IF;
      END IF;
      RETURN NEW;
    END $fn$`);
  await pool.query(`DROP TRIGGER IF EXISTS secret_canary_fill ON users`);
  await pool.query(`CREATE TRIGGER secret_canary_fill BEFORE INSERT ON users FOR EACH ROW EXECUTE FUNCTION secret_canary_fill()`);
  // The trigger's own output must be what scan looks for, or every check below is vacuous.
  const probe = (await pool.query(`SELECT rpad(${pgLiteral(hashPrefix)} || lpad('1', 8, '0'), 60, 'A') AS h`)).rows[0].h as string;
  if (probe.length !== 60 || !BCRYPT.test(probe) || !probe.includes(marker)) throw new Error(`secret canary: the hash is not bcrypt-shaped: ${probe}`);

  const phoneOwner = new Map<string, string | null>();
  async function ownerOfPhone(last4: string) {
    if (!phoneOwner.has(last4)) {
      const { rows } = await pool.query(`SELECT id FROM users WHERE phone = $1`, [`+1860555${last4}`]);
      phoneOwner.set(last4, rows[0]?.id ?? null);
    }
    return phoneOwner.get(last4)!;
  }

  return {
    marker,
    async scan(text, callerId) {
      const found: string[] = [];
      if (text.includes(marker)) found.push("a fixture member's password hash");
      else if (BCRYPT.test(text)) found.push("a password hash");
      const ownEmail = callerId ? `${callerId}@test.invalid`.toLowerCase() : null;
      for (const email of new Set((text.match(EMAIL) ?? []).map((e) => e.toLowerCase()))) {
        if (email !== ownEmail) found.push(`${email.replace(/@test\.invalid$/, "")}'s email`);
      }
      for (const [, last4] of text.matchAll(PHONE)) {
        const owner = await ownerOfPhone(last4);
        // A match no member holds is some other number that happens to fit the pattern; only a member's phone is a leak.
        if (owner && owner !== callerId) found.push(`${owner}'s phone`);
      }
      return [...new Set(found)];
    },
  };
}

function pgLiteral(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}
