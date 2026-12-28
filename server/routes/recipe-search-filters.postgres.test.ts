/**
 * The Recipes list's structured filters must apply to ChefSire's own recipes, not only to TheMealDB's.
 *
 * `GET /api/recipes/search` passes `cuisines`, `diets` and `mealTypes` to `RecipeService.searchLocalRecipes`, which accepted them
 * and ignored them (Greptile, #1893). So with "Dietary: Vegan" chosen, a member's lobster recipe came back under a "Filtered by"
 * bar. `recipes` holds `cuisine` and `meal_type`; it holds no diet, so a diet choice must match no ChefSire recipe.
 *
 * Real HTTP, the real app, real SQL on the production-shaped schema (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("recipe search filters (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "recipe_filters");
  const local = new pg.Pool({ ...scratch.config, max: 4 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@recipe-filters.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const mark = `Zfilt${randomUUID().slice(0, 6)}`;

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const [title, cuisine, mealType] of [
      [`${mark} lobster roll`, "Seafood", "Lunch"],
      [`${mark} green curry`, " thai ", "Dinner"],
      [`${mark} plain toast`, null, null],
    ]) {
      await local.query(`INSERT INTO recipes (title, cuisine, meal_type, ingredients, instructions) VALUES ($1, $2, $3, '[]'::jsonb, '[]'::jsonb)`, [title, cuisine, mealType]);
    }
  });
  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  const titles = async (params: Record<string, string>) => {
    const qs = new URLSearchParams({ q: mark, source: "chefsire", ...params });
    const res = await fetch(`${base()}/api/recipes/search?${qs}`);
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    return (body.items as any[]).map((r) => String(r.title).replace(`${mark} `, "")).sort();
  };

  test("R1 with no filter, all three ChefSire recipes are found (the fixture is real)", async () => {
    assert.deepEqual(await titles({}), ["green curry", "lobster roll", "plain toast"]);
  });

  test("R2 a cuisine choice returns only that cuisine, case- and space-insensitively", async () => {
    assert.deepEqual(await titles({ cuisines: "Seafood" }), ["lobster roll"]);
    assert.deepEqual(await titles({ cuisines: "Thai,Mexican" }), ["green curry"]);
  });

  test("R3 a meal type choice returns only that meal type", async () => {
    assert.deepEqual(await titles({ mealTypes: "Dinner" }), ["green curry"]);
    assert.deepEqual(await titles({ cuisines: "Seafood", mealTypes: "Dinner" }), []);
  });

  test("R4 a diet choice matches no ChefSire recipe, because none records a diet", async () => {
    assert.deepEqual(await titles({ diets: "Vegan" }), []);
    assert.deepEqual(await titles({ diets: "Vegan", cuisines: "Seafood" }), []);
  });
}
