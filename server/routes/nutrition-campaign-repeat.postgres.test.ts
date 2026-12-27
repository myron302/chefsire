/**
 * A nutrition campaign run a second time can still be ended, and another one started after it (2026-12-27, `…KhTBPn`).
 *
 * Why this exists. `user_nutrition_campaigns` is unique on (user_id, campaign_id, status). Ending the active campaign was
 * `UPDATE ... SET status = 'completed' WHERE status = 'active'`, so once a member had completed a campaign and started it again, the
 * second end collided with the first completed row and answered 500. Starting any other campaign ends the active one first, so that
 * answered 500 too: the member was stuck with that campaign active for good. Found while adding the campaign creates to the create
 * answer canary; measured on `main` (start c1, end, start c1, end -> 500; start c2 -> 500).
 *
 *   R1 start, end, start the same campaign again, end again: both ends answer 200 with that campaign completed, nothing is left
 *      active, and there is exactly one completed row for it, holding the second run's start;
 *   R2 after that, another campaign starts (201) and is the one active; starting a third while it is active ends it, even though it
 *      too had been completed before;
 *   R3 ending with nothing active answers 200 with `completedCampaign: null` and writes nothing;
 *   R4 another member's active and completed rows of the same campaigns are untouched by all of it, and a caller who is not signed in
 *      gets 401.
 *
 * Real HTTP, the real app, real SQL on a production-shaped scratch database (CS_TEST_PG_URL; skipped otherwise).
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
  test("nutrition campaign repeat (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "nutrition_campaign_repeat");
  const local = new pg.Pool({ ...scratch.config, max: 4 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@nutrition-campaign-repeat.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const tag = randomUUID().slice(0, 8);
  const alice = `ncr-alice-${tag}`;
  const bob = `ncr-bob-${tag}`;
  const C1 = `canary-c1-${tag}`;
  const C2 = `canary-c2-${tag}`;

  const post = async (as: string | null, path: string, body: unknown = {}) => {
    const r = await fetch(base() + "/api/meal-planner/campaigns" + path, {
      method: "POST", headers: { ...(as ? testAuthHeader(as) : {}), "content-type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, text, json };
  };
  const rowsOf = async (userId: string) =>
    (await local.query(
      "SELECT campaign_id, status, started_at FROM user_nutrition_campaigns WHERE user_id = $1 ORDER BY campaign_id, status",
      [userId],
    )).rows as { campaign_id: string; status: string; started_at: Date | null }[];
  const summary = async (userId: string) => (await rowsOf(userId)).map((r) => `${r.campaign_id}:${r.status}`);

  let bobBefore: unknown[] = [];

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const id of [alice, bob]) {
      await local.query("INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)", [id]);
    }
    // Bob has run c1 once and is running it again: exactly the rows a careless end of Alice's would collide with or change.
    await local.query("INSERT INTO user_nutrition_campaigns (user_id, campaign_id, status, started_at) VALUES ($1, $2, 'completed', '2026-01-01'), ($1, $2, 'active', '2026-02-01')", [bob, C1]);
    bobBefore = await rowsOf(bob);
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("R1 the same campaign started, ended, started again and ended again: both ends succeed, one completed row, the second run's", async () => {
    assert.equal((await post(alice, "/active", { campaignId: C1 })).status, 201);
    const first = await post(alice, "/active/complete");
    assert.equal(first.status, 200, first.text);
    assert.equal(first.json?.completedCampaign?.campaignId, C1);
    const again = await post(alice, "/active", { campaignId: C1 });
    assert.equal(again.status, 201, again.text);
    const secondStart = new Date(again.json.activeCampaign.startedAt).getTime();
    const second = await post(alice, "/active/complete");
    assert.equal(second.status, 200, second.text);
    assert.equal(second.json?.completedCampaign?.campaignId, C1);
    assert.equal(second.json?.completedCampaign?.status, "completed");
    const rows = await rowsOf(alice);
    assert.deepEqual(rows.map((r) => `${r.campaign_id}:${r.status}`), [`${C1}:completed`]);
    assert.equal(new Date(rows[0].started_at!).getTime(), secondStart, "the completed row holds the first run's start, not the second's");
  });

  test("R2 after a repeat, another campaign starts; starting a third ends it even though it had been completed before", async () => {
    const c2 = await post(alice, "/active", { campaignId: C2 });
    assert.equal(c2.status, 201, c2.text);
    assert.deepEqual(await summary(alice), [`${C1}:completed`, `${C2}:active`]);
    // c1 is completed already; switching from c2 to c1 and back to c2 ends each one while its completed row exists.
    assert.equal((await post(alice, "/active/complete")).status, 200);
    assert.equal((await post(alice, "/active", { campaignId: C2 })).status, 201);
    const switched = await post(alice, "/active", { campaignId: C1 });
    assert.equal(switched.status, 201, switched.text);
    assert.deepEqual(await summary(alice), [`${C1}:active`, `${C1}:completed`, `${C2}:completed`]);
    const back = await post(alice, "/active", { campaignId: C2 });
    assert.equal(back.status, 201, back.text);
    assert.deepEqual(await summary(alice), [`${C1}:completed`, `${C2}:active`, `${C2}:completed`]);
  });

  test("R3 ending with nothing active answers 200 with null and writes nothing", async () => {
    assert.equal((await post(alice, "/active/complete")).status, 200);
    const before = await summary(alice);
    const r = await post(alice, "/active/complete");
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json?.completedCampaign, null);
    assert.deepEqual(await summary(alice), before);
  });

  test("R4 another member's rows are untouched, and a caller who is not signed in gets 401", async () => {
    assert.deepEqual(await rowsOf(bob), bobBefore);
    assert.equal((await post(null, "/active/complete")).status, 401);
    assert.equal((await post(null, "/active", { campaignId: C1 })).status, 401);
    assert.deepEqual(await rowsOf(bob), bobBefore);
  });
}
