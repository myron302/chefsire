/**
 * The two pantry cron jobs (server/cron.ts: expiring items at 09:00 and 18:00, low stock at 10:00), run against a production-shaped
 * database. Nothing called either job in a test before this suite, and both swallow every error into `{ success: false }`, which
 * cron.ts ignores, so a job that fails on every run looks exactly like a job with nothing to say.
 *
 * That is what the expiring-items job was doing: it read `pantry_items.expiry_date`, a column pantry_items has never had (the column
 * is `expiration_date`, in Drizzle and in every route that writes it). Every run failed on its first statement, and no member was
 * ever told an item was about to expire.
 *
 * Its duplicate check also matched an item's name as a LIKE substring, so a notification about "Almond Milk" suppressed the one
 * about "Milk", and an item named "%" matched every earlier notification. Both jobs now de-duplicate by the item id each notice
 * carries in its metadata; a notice from before that (metadata `{}`) is matched only by this item's exact message.
 *
 * Real SQL (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("pantry cron jobs (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "pantrycron");
  const local = new pg.Pool({ ...scratch.config, max: 4 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@pantrycron.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) =>
    typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q);
  const { ensureHouseholdSchema } = await import("../routes/pantry/household-schema");
  const { checkExpiringPantryItems, checkLowStockItems } = await import("./pantry-cron.service");

  const OWNER = `pantrycron-owner-${process.pid}`;
  const MEMBER = `pantrycron-member-${process.pid}`;
  const LONER = `pantrycron-loner-${process.pid}`;
  const OUTSIDER = `pantrycron-outsider-${process.pid}`;
  const HOUSEHOLD = randomUUID();

  // Midnight of today + n days, on the database's own clock (the job compares against CURRENT_DATE).
  const dayOffset = async (n: number) => (await local.query(`SELECT (CURRENT_DATE + $1::int)::timestamp AS t`, [n])).rows[0].t as Date;
  const addItem = async (userId: string, name: string, fields: { expiresInDays?: number; quantity?: string; household?: string } = {}) => {
    await local.query(
      `INSERT INTO pantry_items (id, user_id, name, quantity, expiration_date, household_id) VALUES ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), userId, name, fields.quantity ?? null, fields.expiresInDays === undefined ? null : await dayOffset(fields.expiresInDays), fields.household ?? null],
    );
  };
  const notes = async (userId: string, title: string) =>
    (await local.query(`SELECT message FROM notifications WHERE user_id = $1 AND title = $2 `, [userId, title])).rows.map((r) => r.message as string).sort();
  const reset = async () => {
    await local.query(`DELETE FROM notifications WHERE user_id = ANY($1)`, [[OWNER, MEMBER, LONER, OUTSIDER]]);
    await local.query(`DELETE FROM pantry_items WHERE user_id = ANY($1)`, [[OWNER, MEMBER, LONER, OUTSIDER]]);
  };

  test.before(async () => {
    for (const id of [OWNER, MEMBER, LONER, OUTSIDER]) {
      await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1, $2, $3, $4)`, [id, id, `${id}@test.invalid`, id]);
    }
    await ensureHouseholdSchema();
    // Production's pantry_items.household_id references pantry_households (docs/ops/part3b-neon-full-fk-catalog.md, the 2026-11-10
    // read-only catalog). This database got it from server/drizzle/20260106_household_pantry.sql, which points it at the older
    // `households` table, and ensureHouseholdSchema's ADD COLUMN IF NOT EXISTS leaves that alone. Re-point it the way production has it.
    await local.query(`ALTER TABLE pantry_items DROP CONSTRAINT IF EXISTS pantry_items_household_id_fkey`);
    await local.query(`ALTER TABLE pantry_items ADD CONSTRAINT pantry_items_household_id_fkey FOREIGN KEY (household_id) REFERENCES pantry_households(id) ON DELETE SET NULL`);
    await local.query(`INSERT INTO pantry_households (id, name, owner_id, invite_code) VALUES ($1, 'Cron house', $2, $3)`, [HOUSEHOLD, OWNER, `PC${process.pid}`]);
    await local.query(`INSERT INTO pantry_household_members (id, household_id, user_id, role) VALUES ($1, $2, $3, 'owner'), ($4, $2, $5, 'member')`,
      [randomUUID(), HOUSEHOLD, OWNER, randomUUID(), MEMBER]);
  });
  test.beforeEach(reset);
  test.after(async () => {
    await local.end();
    await scratch.drop();
  });

  test("expiring items: the job runs, and tells the owner and the household on days 0, 1 and 3, and nobody else", async () => {
    await addItem(OWNER, "Spinach", { expiresInDays: 0, household: HOUSEHOLD });
    await addItem(OWNER, "Yogurt", { expiresInDays: 1 });
    await addItem(OWNER, "Eggs", { expiresInDays: 2 });
    await addItem(OWNER, "Butter", { expiresInDays: 3 });
    await addItem(OWNER, "Flour", { expiresInDays: 4 });
    await addItem(OWNER, "Old bread", { expiresInDays: -1 });
    await addItem(OUTSIDER, "Their cheese", { expiresInDays: 1 });

    const result = await checkExpiringPantryItems();
    assert.equal(result.success, true, `the job failed: ${(result as any).error}`);
    assert.deepEqual(await notes(OWNER, "Item Expiring Soon"), ["Butter expires in 3 days", "Spinach expires today!", "Yogurt expires in 1 day"]);
    assert.deepEqual(await notes(MEMBER, "Item Expiring Soon"), ["Spinach expires today!"], "a household item reaches the household; a personal one does not");
    assert.deepEqual(await notes(OUTSIDER, "Item Expiring Soon"), ["Their cheese expires in 1 day"]);
    assert.deepEqual(await notes(LONER, "Item Expiring Soon"), []);
  });

  test("expiring items: the evening run does not repeat the morning's notifications", async () => {
    await addItem(OWNER, "Spinach", { expiresInDays: 0, household: HOUSEHOLD });
    await addItem(OWNER, "Yogurt", { expiresInDays: 1 });
    assert.equal((await checkExpiringPantryItems()).success, true);
    assert.equal((await checkExpiringPantryItems()).success, true);
    assert.deepEqual(await notes(OWNER, "Item Expiring Soon"), ["Spinach expires today!", "Yogurt expires in 1 day"]);
    assert.deepEqual(await notes(MEMBER, "Item Expiring Soon"), ["Spinach expires today!"]);
  });

  test("expiring items: one item's notification does not suppress another whose name it contains", async () => {
    await addItem(LONER, "Almond Milk", { expiresInDays: 0 });
    await addItem(LONER, "Milk", { expiresInDays: 1 });
    await addItem(LONER, "%", { expiresInDays: 3 });
    assert.equal((await checkExpiringPantryItems()).success, true);
    assert.deepEqual(await notes(LONER, "Item Expiring Soon"), ["% expires in 3 days", "Almond Milk expires today!", "Milk expires in 1 day"]);
  });

  test("expiring and low stock: an item NAMED like another item's notice does not suppress that item's (Codex on #1685)", async () => {
    await addItem(LONER, "Milk expires tomorrow", { expiresInDays: 0, quantity: "1" });
    await addItem(LONER, "Milk", { expiresInDays: 1, quantity: "1" });
    await addItem(LONER, "Oil is running low (", { quantity: "1" });
    await addItem(LONER, "Oil", { quantity: "1" });
    assert.equal((await checkExpiringPantryItems()).success, true);
    assert.equal((await checkLowStockItems()).success, true);
    assert.deepEqual(await notes(LONER, "Item Expiring Soon"), ["Milk expires in 1 day", "Milk expires tomorrow expires today!"]);
    assert.deepEqual(await notes(LONER, "Low Stock Alert"), [
      "Milk expires tomorrow is running low (1 left)", "Milk is running low (1 left)", "Oil is running low (1 left)", "Oil is running low ( is running low (1 left)",
    ].sort());
  });

  test("two items with the same name are two items: each gets its own notice", async () => {
    await addItem(LONER, "Eggs", { expiresInDays: 1, quantity: "1" });
    await addItem(LONER, "Eggs", { expiresInDays: 1, quantity: "1" });
    assert.equal((await checkExpiringPantryItems()).success, true);
    assert.equal((await checkLowStockItems()).success, true);
    assert.deepEqual(await notes(LONER, "Item Expiring Soon"), ["Eggs expires in 1 day", "Eggs expires in 1 day"]);
    assert.deepEqual(await notes(LONER, "Low Stock Alert"), ["Eggs is running low (1 left)", "Eggs is running low (1 left)"]);
  });

  test("each notice names the item it is about, and the second run is suppressed by that id", async () => {
    await addItem(LONER, "Tofu", { expiresInDays: 1, quantity: "1" });
    assert.equal((await checkExpiringPantryItems()).success, true);
    assert.equal((await checkLowStockItems()).success, true);
    const ids = (await local.query(`SELECT DISTINCT metadata->>'pantryItemId' AS id FROM notifications WHERE user_id = $1`, [LONER])).rows.map((r) => r.id);
    const item = (await local.query(`SELECT id FROM pantry_items WHERE user_id = $1`, [LONER])).rows[0].id;
    assert.deepEqual(ids, [item]);
    // Renaming the item does not make it new: the next run still knows it was announced.
    await local.query(`UPDATE pantry_items SET name = 'Silken Tofu' WHERE id = $1`, [item]);
    assert.equal((await checkExpiringPantryItems()).success, true);
    assert.equal((await checkLowStockItems()).success, true);
    assert.deepEqual(await notes(LONER, "Item Expiring Soon"), ["Tofu expires in 1 day"]);
    assert.deepEqual(await notes(LONER, "Low Stock Alert"), ["Tofu is running low (1 left)"]);
  });

  test("low stock: the job runs, tells the owner and the household once a week, and an item's name does not shadow another's", async () => {
    await addItem(OWNER, "Rice", { quantity: "1", household: HOUSEHOLD });
    await addItem(OWNER, "Brown Rice", { quantity: "1.5" });
    await addItem(OWNER, "Oats", { quantity: "5" });
    await addItem(OWNER, "Salt", { quantity: "0" });
    assert.equal((await checkLowStockItems()).success, true);
    assert.equal((await checkLowStockItems()).success, true);
    assert.deepEqual(await notes(OWNER, "Low Stock Alert"), ["Brown Rice is running low (1 left)", "Rice is running low (1 left)"]);
    assert.deepEqual(await notes(MEMBER, "Low Stock Alert"), ["Rice is running low (1 left)"]);
  });

  test("low stock: last week's notice about one item does not suppress this week's about another whose name it contains", async () => {
    // Fixed order, unlike the test above (whose rows come back in whatever order the scan gives): the longer name's notice exists first.
    await local.query(`INSERT INTO notifications (user_id, type, title, message, link_url) VALUES ($1, 'pantry', 'Low Stock Alert', 'Brown Rice is running low (1 left)', '/pantry')`, [LONER]);
    await local.query(`INSERT INTO notifications (user_id, type, title, message, link_url) VALUES ($1, 'pantry', 'Low Stock Alert', 'Flourx is running low (1 left)', '/pantry')`, [LONER]);
    await addItem(LONER, "Brown Rice", { quantity: "1" });
    await addItem(LONER, "Rice", { quantity: "1" });
    await addItem(LONER, "Flour_", { quantity: "1" });
    assert.equal((await checkLowStockItems()).success, true);
    assert.deepEqual(await notes(LONER, "Low Stock Alert"), [
      "Brown Rice is running low (1 left)", // last week's, not repeated
      "Flour_ is running low (1 left)",
      "Flourx is running low (1 left)",
      "Rice is running low (1 left)",
    ]);
  });
}
