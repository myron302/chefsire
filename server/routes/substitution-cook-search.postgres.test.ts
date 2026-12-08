import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { findCookSwaps } from "./substitutions";

type Row = { id: string; ingredient: string; text: string; ratio: string | null; dietTags: string[] };
type Results = { ingredient: string | null; direct: Row[]; related: Row[]; suggestion: string | null; supportedDietTags: string[] };

const localUrl = process.env.CHE13_POSTGRES_URL;
test("cook substitution HTTP: exact direction, ranked/deduped before cap, diet filtering, and typo suggestion", {
  skip: localUrl ? false : "Set CHE13_POSTGRES_URL to the local ChefSire test database.",
}, async (t) => {
  const url = new URL(localUrl!);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.pathname === "/chef_substitution_test",
    "only the isolated local fixture DB is allowed");
  const client = new pg.Client({ connectionString: localUrl });
  await client.connect();
  t.after(() => client.end());
  await client.query(`
    CREATE TEMP TABLE substitution_ingredients (id text PRIMARY KEY, ingredient text NOT NULL, aliases jsonb NOT NULL DEFAULT '[]');
    CREATE TEMP TABLE substitutions (
      id text PRIMARY KEY, ingredient_id text NOT NULL, text text NOT NULL, components jsonb NOT NULL DEFAULT '[]',
      method jsonb NOT NULL DEFAULT '{}', ratio text, context text,
      diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]', provenance jsonb NOT NULL DEFAULT '[]'
    );
    INSERT INTO substitution_ingredients(id, ingredient) VALUES
      ('bm', 'Buttermilk'), ('bm-copy', 'buttermilk'), ('u', 'Butter'), ('m', 'Milk'), ('mi', 'Miso'),
      ('mr', 'Mirin'), ('a', 'Almond Extract'), ('w', 'Worcestershire sauce'), ('e', 'Egg'), ('eu', 'Eggs uncooked');
    INSERT INTO substitutions (id, ingredient_id, text, ratio, context, provenance)
      SELECT 'copy-' || n, 'bm-copy', 'AAA pending swap', '1:1', 'baking', '[{"source":"substitution_pairs.json"}]'
      FROM generate_series(1, 130) n;
    INSERT INTO substitutions (id, ingredient_id, text, ratio, context) VALUES
      ('b1', 'bm', 'AAA pending swap', '1:1', 'baking'),
      ('b2', 'bm', 'BBB second swap', '1:1', 'baking'),
      ('b3', 'bm', 'AAA pending swap', '1:2', 'sauces'),
      ('u1', 'u', 'Buttermilk', NULL, NULL),
      ('m1', 'm', 'Evaporated milk', NULL, NULL),
      ('mi1', 'mi', 'Soy sauce', NULL, NULL),
      ('mr1', 'mr', 'Dry sherry', NULL, NULL),
      ('a1', 'a', 'Almond liqueur', NULL, NULL),
      ('w1', 'w', 'Brown sauce', NULL, NULL);
    INSERT INTO substitutions (id, ingredient_id, text) SELECT 'untagged-' || n, 'e', 'A candidate ' || n FROM generate_series(1, 130) n;
    INSERT INTO substitutions (id, ingredient_id, text, diet_tags) VALUES
      ('e1', 'e', 'Z applesauce', '["vegetarian","dairy-free"]'),
      ('e2', 'e', 'Z aquafaba', '["vegan"]'),
      ('related-untagged', 'm', 'egg wash', '[]'),
      ('reverse-eggs', 'eu', 'egg (general)', '[]'),
      ('percent', 'm', '100% sample', '[]');
  `);
  const app = express();
  app.get("/api/substitutions", async (req, res, next) => {
    try {
      await findCookSwaps(drizzle(client) as unknown as Parameters<typeof findCookSwaps>[0], req, res);
    } catch (error) {
      next(error);
    }
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const lookup = async (q: string, diet?: string): Promise<Results> => {
    const params = new URLSearchParams({ q, view: "cook" });
    if (diet !== undefined) params.set("diet", diet);
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/substitutions?${params}`);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json() as Promise<Results>;
  };

  const buttermilk = await lookup("buttermilk");
  assert.deepEqual(buttermilk.direct.map((row) => row.id).sort(), ["b1", "b2", "b3"], "copies must not consume the source quota or hide a variant");
  assert.deepEqual(buttermilk.related.map((row) => row.id), ["u1"]);
  for (const query of ["milk", "miso", "mirin", "almond extract", "worcestershire sauce"]) {
    const direct = (await lookup(query)).direct;
    assert.ok(direct.length > 0, query);
    assert.deepEqual([...new Set(direct.map((row) => row.ingredient.toLowerCase()))], [query]);
  }
  assert.equal((await lookup("butermilk")).suggestion, "buttermilk");
  assert.deepEqual((await lookup("egg")).supportedDietTags, ["vegan", "vegetarian", "dairy-free"]);
  const filtered = await lookup("egg", "dairy-free,vegetarian");
  assert.deepEqual(filtered.direct.map((row) => row.id), ["e1"], "tagged rows must be selected before candidate cap");
  assert.deepEqual(filtered.related, [], "the diet condition must apply to ingredient as well as substitution-text matches");
  assert.deepEqual((await lookup("100%")).related.map((row) => row.id), ["percent"], "literal LIKE metacharacters");
  const plural = await lookup(" Eggs ");
  const singular = await lookup("egg");
  assert.equal(plural.ingredient, "Egg");
  assert.ok(plural.direct.length > 0);
  assert.deepEqual(plural.direct, singular.direct, "the explicit plural uses the same canonical direct results");
  assert.deepEqual(plural.related.map((row) => row.id), ["reverse-eggs"], "qualified near matches stay related");
  assert.deepEqual((await lookup("eggs", "vegan")).direct.map((row) => row.id), ["e2"], "alias fallback preserves dietary filtering");
  assert.equal((await lookup("egg whites")).ingredient, null, "do not generalize to culinary qualifiers");
  await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES ('exact-eggs', 'Eggs')");
  await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES ('eggs-direct', 'exact-eggs', 'Exact source swap')");
  assert.deepEqual((await lookup("eggs")).direct.map((row) => row.id), ["eggs-direct"], "exact catalog names take precedence over the alias");
});
