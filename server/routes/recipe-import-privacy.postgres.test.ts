/**
 * A recipe a member imports must not become a public recipe nobody owns.
 *
 * The import page tells the member "Imported recipes are added privately to your account as standalone recipes"
 * (client/src/pages/ImportPaprikaPage.tsx). The server did the opposite. `recipes` has no owner column: an ordinary recipe is
 * public (lib/recipe-visibility.ts: only a club-created recipe is ever hidden), and `toRecipeInsert` in import-paprika.ts wrote
 * no post, no club and no member. So every recipe a member imported from Paprika, AnyList, Plan to Eat or a URL became a public
 * recipe that anyone, signed in or not, could find in /api/recipes/search, attributed to nobody, and that its importer could not
 * tell apart from anyone else's. A Paprika recipe with no directions published its private notes as the instructions.
 *
 * Until imported recipes can be owned and private, the four import routes refuse (503 RECIPE_IMPORT_PAUSED) and write nothing.
 * I1 is the guard: it imports a real .paprikarecipes file and requires that nothing is written and an anonymous search does not
 * find it. With the refusal removed, it fails on both counts -- which is the defect, measured.
 *
 * Real HTTP, the real app, real SQL on the production-shaped schema (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import zlib from "node:zlib";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { testAuthHeader } from "../test-support/auth-test-env";

const PG_URL = process.env.CS_TEST_PG_URL;

/** A .paprikarecipes export: a ZIP of stored entries, each a gzipped Paprika JSON recipe (the format parsePaprikaLikeFile reads). */
function paprikaExport(recipe: Record<string, unknown>): Buffer {
  const name = Buffer.from(`${recipe.name}.paprikarecipe`);
  const data = zlib.gzipSync(Buffer.from(JSON.stringify(recipe)));
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4); // version
  header.writeUInt16LE(0, 6); // flags: no data descriptor
  header.writeUInt16LE(0, 8); // stored
  header.writeUInt32LE(zlib.crc32(data), 14);
  header.writeUInt32LE(data.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(name.length, 26);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  return Buffer.concat([header, name, data, end]);
}

if (!PG_URL) {
  test("recipe import privacy (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "import_privacy");
  const local = new pg.Pool({ ...scratch.config, max: 4 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@import-privacy.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const member = `import-member-${randomUUID().slice(0, 8)}`;

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)`, [member]);
  });
  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  const recipeCount = async () => Number((await local.query("SELECT count(*)::int AS n FROM recipes")).rows[0].n);

  test("I1 a member's Paprika import is not written as a public recipe that anyone can find", async () => {
    const title = `Grandma Rose private stew ${randomUUID().slice(0, 8)}`;
    const file = paprikaExport({ uid: randomUUID(), name: title, ingredients: "1 secret thing", notes: "only for family -- the real ratio is 3:1" });
    const form = new FormData();
    form.append("recipesFile", new Blob([file]), "mine.paprikarecipes");
    const before = await recipeCount();
    const res = await fetch(`${base()}/api/recipes/import-paprika`, { method: "POST", headers: testAuthHeader(member), body: form });
    const body = await res.json().catch(() => null);
    assert.equal(res.status, 503, JSON.stringify(body));
    assert.equal(body?.code, "RECIPE_IMPORT_PAUSED");
    assert.equal(await recipeCount(), before, "the import wrote a recipe");
    const search = await fetch(`${base()}/api/recipes/search?q=${encodeURIComponent(title)}&source=local`);
    assert.equal(search.status, 200);
    assert.ok(!(await search.text()).includes(title), "an anonymous search finds the member's imported recipe");
  });

  test("I2 every import route refuses the same way, signed in, and writes nothing", async () => {
    const before = await recipeCount();
    for (const path of ["/api/recipes/import-paprika", "/api/recipes/import-anylist", "/api/recipes/import-plan-to-eat", "/api/recipes/import-url"]) {
      const res = await fetch(`${base()}${path}`, {
        method: "POST",
        headers: { ...testAuthHeader(member), "content-type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/recipe" }),
      });
      const body = await res.json().catch(() => null);
      assert.equal(res.status, 503, `${path}: ${JSON.stringify(body)}`);
      assert.equal(body?.code, "RECIPE_IMPORT_PAUSED", path);
      assert.match(body?.error ?? "", /paused/i, path);
    }
    assert.equal(await recipeCount(), before);
    // Still authenticated first: an anonymous caller learns nothing new.
    assert.equal((await fetch(`${base()}/api/recipes/import-url`, { method: "POST" })).status, 401);
  });
}
