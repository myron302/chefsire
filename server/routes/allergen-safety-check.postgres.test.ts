/**
 * The allergy checks can say that a tracked allergen IS present. They never say that something is safe, and members cannot write the
 * shared product list they read.
 *
 * Why this exists (found 2026-12-26 by `…KhTD1h` on #1949; GPT chose option (c) on #1536 at 13:39 UTC). `product_allergens` is one
 * table shared by every member, with no owner. `POST /api/allergies/product-allergens` let any member overwrite any barcode's list -- an
 * empty list included -- and `POST /api/allergies/check-barcode/:barcode` then told every member "This product is safe for all family
 * members". `check-recipe` said the same of a recipe with no allergen row, of a member with no family, and of one with no profiles.
 * GPT's read-only production count (13:39 UTC): `product_allergens` holds 0 rows, so no poisoned entry exists today.
 *
 * A1 an anonymous caller is refused by all three routes (401), and nothing is written;
 * A2 the shared write answers 503 PRODUCT_ALLERGEN_WRITES_PAUSED and writes nothing: no new row, and an existing row is unchanged;
 * A3 every unknown barcode outcome (no family, no profiles, no product, empty lists, no listed match) is `safe: null`, with label advice;
 * A4 a listed match is `safe: false`, with the member, the severity and "contains" vs "may-contain" kept;
 * A5 the same for a recipe: unknown outcomes are `safe: null`, a listed match is `safe: false`, and a private club's recipe is 404 to an
 *    outsider while its member gets the answer;
 * A6 no answer in this suite has `safe: true` or calls anything "safe for".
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
  test("allergen safety check (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "allergen_check");
  const local = new pg.Pool({ ...scratch.config, max: 6 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@allergen-check.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tag = randomUUID().slice(0, 8);
  const answers: string[] = [];

  const post = async (path: string, as: string | null, body: Record<string, unknown> = {}) => {
    const r = await fetch(base() + path, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(15_000),
      headers: { ...(as ? testAuthHeader(as) : {}), "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const text = await r.text();
    answers.push(`${path}: ${text}`);
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, json, text };
  };
  const one = async (q: string, values: unknown[] = []) => (await local.query(q, values)).rows[0];
  const member = async (name: string) => {
    const id = `alc-${name}-${tag}`;
    await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)`, [id]);
    return id;
  };
  const family = async (userId: string, name: string) => (await one(`INSERT INTO family_members (user_id, name, relationship) VALUES ($1, $2, 'child') RETURNING id`, [userId, name])).id as string;
  const profile = async (familyMemberId: string, allergen: string, severity: string) =>
    local.query(`INSERT INTO allergen_profiles (family_member_id, allergen, severity) VALUES ($1, $2, $3)`, [familyMemberId, allergen, severity]);
  const product = async (barcode: string, allergens: string[], mayContain: string[] = []) =>
    local.query(`INSERT INTO product_allergens (barcode, product_name, allergens, may_contain) VALUES ($1, $2, $3::jsonb, $4::jsonb)`,
      [barcode, `Product ${barcode}`, JSON.stringify(allergens), JSON.stringify(mayContain)]);
  const recipe = async (title: string, allergens: string[] | null, extra: { clubId?: string } = {}) => {
    const r = await one(`INSERT INTO recipes (title, ingredients, instructions, origin_club_id) VALUES ($1, '["x"]'::jsonb, '["y"]'::jsonb, $2) RETURNING id`, [title, extra.clubId ?? null]);
    if (allergens) await local.query(`INSERT INTO recipe_allergens (recipe_id, allergens) VALUES ($1, $2::jsonb)`, [r.id, JSON.stringify(allergens)]);
    return r.id as string;
  };

  // Members, each with the family set-up its name says.
  let lonely: string, unprofiled: string, peanutFamily: string;
  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    lonely = await member("lonely");
    unprofiled = await member("unprofiled");
    await family(unprofiled, "No profile child");
    peanutFamily = await member("peanut");
    await profile(await family(peanutFamily, "Peanut child"), "peanut", "severe");
  });
  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("A1 an anonymous caller is refused by all three routes, and nothing is written", async () => {
    const barcode = `anon-${tag}`;
    for (const path of ["/api/allergies/product-allergens", `/api/allergies/check-barcode/${barcode}`, `/api/allergies/check-recipe/${randomUUID()}`]) {
      const r = await post(path, null, { barcode, productName: "Anon bar", allergens: [] });
      assert.equal(r.status, 401, `${path} answered ${r.status} to an anonymous caller: ${r.text}`);
    }
    assert.equal((await one(`SELECT count(*)::int AS n FROM product_allergens WHERE barcode = $1`, [barcode])).n, 0);
  });

  test("A2 the shared product write is paused: 503 with its code, no new row, and an existing row unchanged", async () => {
    const fresh = `fresh-${tag}`;
    const created = await post("/api/allergies/product-allergens", peanutFamily, { barcode: fresh, productName: "Fresh bar", allergens: ["peanut"] });
    assert.equal(created.status, 503, created.text);
    assert.equal(created.json?.code, "PRODUCT_ALLERGEN_WRITES_PAUSED", created.text);
    assert.equal((await one(`SELECT count(*)::int AS n FROM product_allergens WHERE barcode = $1`, [fresh])).n, 0, "a paused write created a row");

    // The attack: empty a product's list, so every family's check stops warning.
    const existing = `existing-${tag}`;
    await product(existing, ["peanut"], ["tree nut"]);
    const before = await one(`SELECT product_name, allergens, may_contain FROM product_allergens WHERE barcode = $1`, [existing]);
    const overwrite = await post("/api/allergies/product-allergens", lonely, { barcode: existing, productName: "Renamed", allergens: [], mayContain: [] });
    assert.equal(overwrite.status, 503, overwrite.text);
    assert.equal(overwrite.json?.code, "PRODUCT_ALLERGEN_WRITES_PAUSED");
    assert.deepEqual(await one(`SELECT product_name, allergens, may_contain FROM product_allergens WHERE barcode = $1`, [existing]), before, "a paused write changed the row");
    // And the family is still warned about it.
    const check = await post(`/api/allergies/check-barcode/${existing}`, peanutFamily);
    assert.equal(check.json?.safe, false, check.text);
  });

  test("A3 every barcode outcome that is not a listed match is unknown (safe: null) with label advice, never safe", async () => {
    await product(`empty-${tag}`, [], []);
    await product(`milk-${tag}`, ["milk"], ["soy"]);
    const cases: [string, string, string][] = [
      ["no family", lonely, `milk-${tag}`],
      ["no profiles", unprofiled, `milk-${tag}`],
      ["no product", peanutFamily, `absent-${tag}`],
      ["empty lists", peanutFamily, `empty-${tag}`],
      ["no listed match", peanutFamily, `milk-${tag}`],
    ];
    for (const [what, who, barcode] of cases) {
      const r = await post(`/api/allergies/check-barcode/${barcode}`, who);
      assert.equal(r.status, 200, `${what}: ${r.text}`);
      assert.equal(r.json?.safe, null, `${what}: ${r.text}`);
      assert.deepEqual(r.json?.warnings, [], `${what}: ${r.text}`);
      assert.match(String(r.json?.message), /check the label|nothing was checked/i, `${what}: ${r.text}`);
      assert.doesNotMatch(r.text, /add allergen info|please add/i, `${what}: invites the member to submit data: ${r.text}`);
    }
  });

  test("A4 a listed barcode match is safe: false, with the member, severity and contains vs may-contain kept", async () => {
    await product(`contains-${tag}`, ["peanut"], []);
    await product(`maycontain-${tag}`, [], ["peanut"]);
    const contains = await post(`/api/allergies/check-barcode/contains-${tag}`, peanutFamily);
    assert.equal(contains.json?.safe, false, contains.text);
    assert.equal(contains.json?.hasSevereWarning, true, contains.text);
    assert.deepEqual(contains.json?.warnings, [{ memberName: "Peanut child", allergen: "peanut", severity: "severe", relationship: "child", certainty: "contains" }]);
    const may = await post(`/api/allergies/check-barcode/maycontain-${tag}`, peanutFamily);
    assert.equal(may.json?.safe, false, may.text);
    assert.equal(may.json?.warnings?.[0]?.certainty, "may-contain", may.text);
  });

  test("A5 a recipe: unknown outcomes are safe: null, a listed match is safe: false, and a private club's recipe is 404 to an outsider", async () => {
    const noRow = await recipe(`No row ${tag}`, null);
    const emptyRow = await recipe(`Empty row ${tag}`, []);
    const milk = await recipe(`Milk ${tag}`, ["milk"]);
    const peanut = await recipe(`Peanut ${tag}`, ["peanut"]);
    const cases: [string, string, string][] = [
      ["no family", lonely, peanut], ["no profiles", unprofiled, peanut], ["no allergen row", peanutFamily, noRow],
      ["an empty allergen row", peanutFamily, emptyRow], ["no listed match", peanutFamily, milk],
    ];
    for (const [what, who, id] of cases) {
      const r = await post(`/api/allergies/check-recipe/${id}`, who);
      assert.equal(r.status, 200, `${what}: ${r.text}`);
      assert.equal(r.json?.safe, null, `${what}: ${r.text}`);
      assert.deepEqual(r.json?.warnings, [], `${what}: ${r.text}`);
      assert.match(String(r.json?.message), /check every ingredient|nothing was checked/i, `${what}: ${r.text}`);
    }
    const match = await post(`/api/allergies/check-recipe/${peanut}`, peanutFamily);
    assert.equal(match.json?.safe, false, match.text);
    assert.equal(match.json?.hasSevereWarning, true, match.text);
    assert.deepEqual(match.json?.warnings, [{ memberName: "Peanut child", allergen: "peanut", severity: "severe", relationship: "child" }]);

    // The private-recipe rule is unchanged: an outsider gets 404, the club's member gets the warning.
    const clubOwner = await member("clubowner");
    await profile(await family(clubOwner, "Club child"), "peanut", "severe");
    const club = await one(`INSERT INTO clubs (creator_id, name, is_public) VALUES ($1, $2, false) RETURNING id`, [clubOwner, `Allergen club ${tag}`]);
    await local.query(`INSERT INTO club_memberships (club_id, user_id, role) VALUES ($1, $2, 'owner')`, [club.id, clubOwner]);
    const hidden = await recipe(`Hidden ${tag}`, ["peanut"], { clubId: club.id });
    const outsider = await post(`/api/allergies/check-recipe/${hidden}`, peanutFamily);
    assert.equal(outsider.status, 404, outsider.text);
    assert.doesNotMatch(outsider.text, /peanut/i);
    const insider = await post(`/api/allergies/check-recipe/${hidden}`, clubOwner);
    assert.equal(insider.status, 200, insider.text);
    assert.equal(insider.json?.safe, false, insider.text);
  });

  test("A6 no answer in this suite says safe: true or calls anything safe for anyone", () => {
    assert.ok(answers.length >= 20, `only ${answers.length} answers were seen`);
    assert.deepEqual(answers.filter((a) => /"safe"\s*:\s*true/.test(a) || /\bsafe for\b/i.test(a)), []);
  });
}
