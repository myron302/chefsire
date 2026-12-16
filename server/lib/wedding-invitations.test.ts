import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { PgDialect } from "drizzle-orm/pg-core";
process.env.DATABASE_URL ||= "postgresql://unused:unused@localhost/unused_test";
const { db } = await import("../db");
const { createWeddingInvitation, invitationCapFor, PREMIUM_INVITATION_CAP, TRIAL_ELITE_INVITATION_CAP } = await import("./wedding-invitations");

/**
 * A fake transaction over one account's invitations. `trial` is the cardless trial row's tier (or null), `paid` the tier verified
 * Square evidence grants (or null). Each guest is distinct by address unless the test says otherwise.
 */
function fakeAccount(t: any, start: number) {
  const state = { trial: "premium" as string | null, trialActive: true, paid: null as string | null, guests: [] as Array<{ guestEmail: string }> };
  for (let i = 0; i < start; i++) state.guests.push({ guestEmail: `seed-${i}@example.test` });
  let locked = false;
  const tx = {
    execute: async (statement: any) => {
      const query = new PgDialect().sqlToQuery(statement);
      if (query.sql.includes("FOR UPDATE")) { assert.equal(query.params[0], "owner"); locked = true; return { rows: [{ id: "owner" }] }; }
      assert.equal(locked, true, "lock precedes entitlement, duplicate check, count and insert");
      if (query.sql.includes("wedding_intro_trials")) {
        return { rows: state.trial ? [{ tier: state.trial, active: state.trialActive, revokedAt: null, activatedAt: new Date(), expiresAt: new Date(Date.now() + 1000), remainingDays: 1 }] : [] };
      }
      if (query.sql.includes("wedding_square_subscriptions")) {
        return { rows: state.paid ? [{ subscriptionId: "s", tier: state.paid, paidThrough: new Date(Date.now() + 86_400_000).toISOString(), evidenceCount: 1 }] : [] };
      }
      assert.equal(query.params[0], "owner", "every invitation read is scoped to the account");
      if (query.sql.includes("lower(guest_email)")) {
        const wanted = String(query.params[1]).toLowerCase();
        return { rows: state.guests.some((g) => g.guestEmail.toLowerCase() === wanted) ? [{ "?column?": 1 }] : [] };
      }
      assert.match(query.sql, /count\(\*\)/);
      return { rows: [{ count: state.guests.length }] };
    },
    insert: () => ({ values: (row: any) => ({ returning: async () => { state.guests.push(row); return [{ ...row, id: state.guests.length }]; } }) }),
  };
  t.mock.method(db, "transaction", async (fn: any) => { locked = false; return fn(tx); });
  let n = 0;
  const guest = (email = `guest-${n++}@example.test`) => ({ userId: "forged", guestName: "Guest", guestEmail: email, tokenHash: `hash-${n}` });
  return { state, guest };
}

test("new invitation writes enforce current Wedding tier and cap without trimming existing guests", async (t) => {
  // Corrected 2026-12-13: this test used ONE address for every invitation. That was a fixture shortcut, not a rule, and one
  // address may now be invited once per account (W2 below), so each invitation here has its own address.
  const { state, guest } = fakeAccount(t, PREMIUM_INVITATION_CAP - 1);
  const created = await createWeddingInvitation("owner", guest());
  assert.equal(created.userId, "owner");
  assert.equal(state.guests.length, PREMIUM_INVITATION_CAP);
  await assert.rejects(createWeddingInvitation("owner", guest()), /150 guests/);
  assert.equal(state.guests.length, PREMIUM_INVITATION_CAP);
  state.trial = "elite";
  await createWeddingInvitation("owner", guest());
  assert.equal(state.guests.length, PREMIUM_INVITATION_CAP + 1);
  state.trialActive = false;
  await assert.rejects(createWeddingInvitation("owner", guest()), /Wedding access required/);
  assert.equal(state.guests.length, PREMIUM_INVITATION_CAP + 1);
});

test("W1: Elite from the cardless trial alone is capped; Elite from verified payment is not", async (t) => {
  const saved = { ...process.env };
  t.after(() => { for (const k of ["WEDDING_SQUARE_VERIFIED_PAID_ENTITLEMENTS_ENABLED", "SQUARE_ENV", "WEDDING_SQUARE_SANDBOX_ENROLLMENT_ENABLED"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
  process.env.WEDDING_SQUARE_VERIFIED_PAID_ENTITLEMENTS_ENABLED = "true";
  process.env.SQUARE_ENV = "sandbox";
  process.env.WEDDING_SQUARE_SANDBOX_ENROLLMENT_ENABLED = "true";
  const { state, guest } = fakeAccount(t, TRIAL_ELITE_INVITATION_CAP - 1);
  state.trial = "elite";
  await createWeddingInvitation("owner", guest());
  await assert.rejects(createWeddingInvitation("owner", guest()), new RegExp(`free trial supports ${TRIAL_ELITE_INVITATION_CAP} guests`));
  assert.equal(state.guests.length, TRIAL_ELITE_INVITATION_CAP);
  // Paid Premium under an Elite trial is still Elite only by the trial.
  state.paid = "premium";
  await assert.rejects(createWeddingInvitation("owner", guest()), /free trial supports/);
  // Paid Elite, with or without a trial beside it: no cap.
  state.paid = "elite";
  await createWeddingInvitation("owner", guest());
  state.trial = null;
  await createWeddingInvitation("owner", guest());
  assert.equal(state.guests.length, TRIAL_ELITE_INVITATION_CAP + 2);
});

test("W2: one invitation per address per account, compared without case", async (t) => {
  const { state, guest } = fakeAccount(t, 0);
  state.trial = "elite";
  await createWeddingInvitation("owner", guest("ann@example.test"));
  await assert.rejects(createWeddingInvitation("owner", guest("Ann@Example.TEST")), /already been invited/);
  assert.equal(state.guests.length, 1);
});

test("W3: the cap each entitlement gets", () => {
  assert.equal(invitationCapFor({ currentTier: "premium", paidTier: null }), PREMIUM_INVITATION_CAP);
  assert.equal(invitationCapFor({ currentTier: "premium", paidTier: "premium" }), PREMIUM_INVITATION_CAP);
  assert.equal(invitationCapFor({ currentTier: "elite", paidTier: null }), TRIAL_ELITE_INVITATION_CAP);
  assert.equal(invitationCapFor({ currentTier: "elite", paidTier: "premium" }), TRIAL_ELITE_INVITATION_CAP);
  assert.equal(invitationCapFor({ currentTier: "elite", paidTier: "elite" }), null);
  assert.ok(TRIAL_ELITE_INVITATION_CAP > PREMIUM_INVITATION_CAP, "the trial never offers less than paid Premium");
});
