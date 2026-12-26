/**
 * What a member is told about a verification link's life matches the life it has.
 *
 * GPT's read-only production read (#1536, 2026-12-25 17:36 ET): `email_verification_tokens.expires_at` defaults to
 * `now() + '00:30:00'::interval`, and all six existing rows lived ~30 minutes, none ~24 hours. AuthService inserts without an
 * explicit expiry, so that default is the link's whole life. Before 2026-12-26 the verify-email page and the email itself both said
 * "expires in 24 hours", and Drizzle declared 24 hours, so every disposable database built from the schema did too.
 *
 *  L1  the Drizzle declaration is 30 minutes (the life itself is proved on a pushed database by verification-link-recovery R9)
 *  L2  the email and the page state the declared life, and nothing in either says 24 hours
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { getTableColumns, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { emailVerificationTokens } from "../../shared/schema";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

function declaredMinutes(): number {
  const column: any = getTableColumns(emailVerificationTokens).expiresAt;
  const rendered = new PgDialect().sqlToQuery(column.default as SQL).sql;
  const m = rendered.match(/^now\(\) \+ interval '(\d+) (minutes|hours)'$/);
  assert.ok(m, `an expiry default this test can read: ${rendered}`);
  return Number(m[1]) * (m[2] === "hours" ? 60 : 1);
}

test("L1 the declared verification link life is production's 30 minutes", () => {
  assert.equal(declaredMinutes(), 30);
});

test("L2 the email and the verify-email page state the declared life, and never 24 hours", () => {
  const phrase = `expires in ${declaredMinutes()} minutes`;
  const mailer = read("./mailer.ts");
  const sendVerification = mailer.slice(mailer.indexOf("export async function sendVerificationEmail"));
  const body = sendVerification.slice(0, sendVerification.indexOf("\n}\n"));
  assert.ok(body.includes(phrase), `the verification email says "${phrase}"`);
  assert.doesNotMatch(body, /24 hours/);
  const page = read("../../client/src/pages/auth/verify-email.tsx");
  assert.ok(page.includes(phrase), `the verify-email page says "${phrase}"`);
  assert.doesNotMatch(page, /24 hours/);
});
