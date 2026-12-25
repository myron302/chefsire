/**
 * The pantry household never hands one member another member's email address.
 *
 * Measured 2026-12-25 on `main` at 303c1997 (`…KhTCM4`), before this change:
 *   - `POST /api/pantry/household/invite` answered `user: { id, username, email }` for whatever username, id or email it was given. Any member
 *     can create a household and so become an owner who may invite, so this turned any username or id into that member's email.
 *   - `GET /api/pantry/household`, and the create and join answers, listed every member's email to every other member. Joining needs only
 *     the invite code.
 *   - `GET /api/pantry/household/invites` gave the invited member the inviter's email, and the inviter can invite anyone.
 * None of these GETs is reachable by the member GET sweep's fixture (it creates no household or invite), and the worst is a POST.
 *
 *   H1  inviting by username, by id, and by email answers no email, and the message names the username
 *   H2  the invited member's invite list does not carry the inviter's email
 *   H3  the household, as the owner and as a member who joined by code and by invite, carries nobody's email
 *
 * Real HTTP, the real app, real SQL (CS_TEST_PG_URL; skipped otherwise).
 *
 * Fixture note: production's `pantry_household_members` has `created_at` (household-utils reads it; the record's open schema question),
 * while Drizzle declares `joined_at`, so the routes answer 500 on a database built from Drizzle. This suite adds `created_at` to its own
 * scratch copy, to be shaped like production. It changes nothing outside that copy.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { testAuthHeader } from "../test-support/auth-test-env";

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("pantry household privacy (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "hhpriv");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@hhpriv.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { ensureHouseholdSchema } = await import("./pantry/household-schema");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const tag = randomUUID().slice(0, 8);
  const U = { owner: `hh-owner-${tag}`, target: `hh-target-${tag}`, viaId: `hh-viaid-${tag}`, viaEmail: `hh-viaemail-${tag}`, joiner: `hh-joiner-${tag}` } as const;
  const emailOf = (id: string) => `${id}@private.invalid`;
  // A username distinct from the id, so inviting by username and inviting by id exercise different lookups (Greptile, #1907).
  const nameOf = (id: string) => `name-${id}`;
  const anyEmail = (text: string) => Object.values(U).filter((id) => text.includes(emailOf(id)));

  async function call(method: string, path: string, as: string, body?: unknown) {
    const res = await fetch(base() + path, {
      method,
      headers: { ...testAuthHeader(as), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    return { status: res.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  }

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const id of Object.values(U)) {
      await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $2::text, $3::text, $1::text)`, [id, nameOf(id), emailOf(id)]);
    }
    await ensureHouseholdSchema();
    await local.query(`ALTER TABLE pantry_household_members ADD COLUMN IF NOT EXISTS created_at timestamp DEFAULT now()`);
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("H1-H3 no household answer carries another member's email", async () => {
    const created = await call("POST", "/api/pantry/household", U.owner, { name: "Privacy household" });
    assert.equal(created.status, 200, created.text);
    assert.deepEqual(anyEmail(created.text), [], "the create answer");
    const inviteCode = created.json?.household?.inviteCode;
    assert.ok(inviteCode, created.text);

    // H1
    for (const [target, given] of [[U.target, nameOf(U.target)], [U.viaId, U.viaId], [U.viaEmail, emailOf(U.viaEmail)]] as const) {
      const invited = await call("POST", "/api/pantry/household/invite", U.owner, { emailOrUserId: given });
      assert.equal(invited.status, 200, `inviting ${given}: ${invited.text}`);
      assert.equal(invited.json?.user?.id, target, "the invite reached the member it named");
      // Typed by the owner, an email may come back as typed; any OTHER member's email must not.
      assert.deepEqual(anyEmail(invited.text).filter((id) => emailOf(id) !== given), [], `inviting ${given} answered an email: ${invited.text}`);
      assert.ok(!("email" in (invited.json?.user ?? {})), `inviting ${given}: the answer has an email field`);
      assert.equal(invited.json?.message, `Invite sent to ${nameOf(target)}`);
      assert.equal(invited.json?.user?.username, nameOf(target));
    }

    // H2
    const invites = await call("GET", "/api/pantry/household/invites", U.target);
    assert.equal(invites.status, 200, invites.text);
    assert.equal(invites.json?.invites?.length, 1, invites.text);
    assert.equal(invites.json.invites[0].invitedBy.username, nameOf(U.owner));
    assert.deepEqual(anyEmail(invites.text), [], "the invite list carried an email");

    // H3: one member by invite, one by code; then every view of the household.
    const accepted = await call("POST", `/api/pantry/household/invites/${invites.json.invites[0].id}/accept`, U.target);
    assert.equal(accepted.status, 200, accepted.text);
    assert.deepEqual(anyEmail(accepted.text), [], "the accept answer");
    const joined = await call("POST", "/api/pantry/household/join", U.joiner, { inviteCode });
    assert.equal(joined.status, 200, joined.text);
    assert.deepEqual(anyEmail(joined.text), [], "the join answer");
    for (const as of [U.owner, U.target, U.joiner]) {
      const view = await call("GET", "/api/pantry/household", as);
      assert.equal(view.status, 200, `${as}: ${view.text}`);
      const usernames = (view.json?.members ?? []).map((m: any) => m.username).sort();
      assert.deepEqual(usernames, [U.joiner, U.owner, U.target].map(nameOf).sort(), `${as} sees the members: ${view.text}`);
      assert.deepEqual(anyEmail(view.text), [], `${as}'s view of the household carried an email`);
      for (const m of view.json.members) assert.deepEqual(Object.keys(m).sort(), ["role", "userId", "username"], "only these member fields");
    }
  });
}
