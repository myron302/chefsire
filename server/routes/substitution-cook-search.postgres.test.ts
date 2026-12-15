import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { findCookSwaps } from "./substitutions";

type Row = { id: string; ingredient: string; text: string; ratio: string | null; dietTags: string[] };
type Results = { ingredient: string | null; direct: Row[]; related: Row[]; suggestion: string | null; supportedDietTags: string[]; directPage?: { nextCursor: string | null; limited: boolean } };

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
      method jsonb NOT NULL DEFAULT '{}', ratio text, context text, signature text NOT NULL DEFAULT '',
      diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]', provenance jsonb NOT NULL DEFAULT '[]'
    );
    INSERT INTO substitution_ingredients(id, ingredient) VALUES
      ('bm', 'Buttermilk'), ('bm-copy', 'buttermilk'), ('u', 'Butter'), ('m', 'Milk'), ('mi', 'Miso'),
      ('mr', 'Mirin'), ('a', 'Almond Extract'), ('w', 'Worcestershire sauce'), ('e', 'Egg'), ('eu', 'Eggs uncooked'),
      ('bs', 'Brown sugar'), ('ap', 'All purpose flour'), ('cb', 'Chicken breast'),
      ('tom', 'Tomato'), ('tlo', 'Tomatillo'), ('tc', 'Tortilla chip'), ('jute', 'Jute leaf'), ('amaranth', 'Amaranth leaf'), ('dried-apple', 'Dried apple'),
      ('lime-tc', 'Lime tortilla chips'), ('canned-tuna', 'Canned tuna'), ('sc', 'Scallion'), ('go', 'Green onion'), ('bks', 'Baking soda'),
      ('cs', 'Confectioners sugar'), ('sb', 'Salted butter'), ('usb', 'Unsalted butter'),
      ('cor', 'Coriander'), ('cil', 'Cilantro'), ('bkp', 'Baking powder'),
      ('co', 'Cornstarch'), ('co-space', 'Corn starch'), ('bael', 'Bael fruit');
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
      ('w1', 'w', 'Brown sauce', NULL, NULL),
      ('sugar-direct', 'bs', 'Molasses blend', NULL, NULL),
      ('flour-direct', 'ap', 'Wheat flour blend', NULL, NULL),
      ('chicken-direct', 'cb', 'Turkey breast', NULL, NULL),
      ('tomato-direct', 'tom', 'Red pepper', NULL, NULL),
      ('tomatillo-direct', 'tlo', 'Green tomato', NULL, NULL),
      ('tc-direct', 'tc', 'Pita chip', NULL, NULL),
      ('jute-direct', 'jute', 'Spinach', NULL, NULL),
      ('jute-reverse', 'u', 'Jute leaf', NULL, NULL),
      ('amaranth-direct', 'amaranth', 'Baby spinach', NULL, NULL),
      ('amaranth-reverse', 'u', 'Amaranth leaf', NULL, NULL),
      ('dried-apple-direct', 'dried-apple', 'Dried pear', NULL, NULL),
      ('tc-flavored-direct', 'lime-tc', 'Lime pita chip', NULL, NULL),
      ('canned-tuna-direct', 'canned-tuna', 'Canned salmon', NULL, NULL),
      ('tc-reverse', 'u', 'Tortilla chip', NULL, NULL),
      ('scallion-direct', 'sc', 'Chives', NULL, NULL),
      ('green-onion-direct', 'go', 'Leek', NULL, NULL),
      ('soda-direct', 'bks', 'Reviewed soda swap', NULL, NULL),
      ('confsugar-direct', 'cs', 'Ground sugar blend', NULL, NULL),
      ('salted-direct', 'sb', 'Salted swap', NULL, NULL),
      ('unsalted-direct', 'usb', 'Unsalted swap', NULL, NULL),
      ('cilantro-direct', 'cil', 'Leaf herb swap', NULL, NULL),
      ('coriander-direct', 'cor', 'Ground spice swap', NULL, NULL),
      ('powder-direct', 'bkp', 'Reviewed powder swap', NULL, NULL),
      ('corn-direct', 'co', 'Ordinary cornstarch swap', NULL, NULL),
      ('corn-space-direct', 'co-space', 'Other catalog swap', NULL, NULL);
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
  const request = (params: URLSearchParams) =>
    fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/substitutions?${params}`);
  const search = async (params: URLSearchParams): Promise<Results> => {
    const response = await request(params);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json() as Promise<Results>;
  };
  const paramsFor = (q: string, diet?: string) => {
    const params = new URLSearchParams({ q, view: "cook" });
    if (diet !== undefined) params.set("diet", diet);
    return params;
  };
  const lookup = (q: string, diet?: string) => search(paramsFor(q, diet));
  const pageParams = (q: string, cursor?: string, diet?: string) => {
    const params = paramsFor(q, diet);
    params.set("directPages", "1");
    if (cursor) params.set("directCursor", cursor);
    return params;
  };

  const reviewedFoodLabels = [
    ["blueberries", "blueberry"],
    ["blackberries", "blackberry"],
    ["boysenberries", "boysenberry"],
    ["cape gooseberries", "cape gooseberry"],
    ["chives", "chive"],
    ["dried cherries", "dried cherry"],
    ["cloudberries", "cloudberry"],
    ["octopus", "octopu"],
    ["punt e mes", "punt è me"],
    ["maggi seasoning", "maggi s seasoning sauce"],
    ["paneer", "panir"],
    ["pont-l'évêque", "pont l evêque"],
    ["bleu d'auvergne", "bleu d auvergne"],
    ["fourme d'ambert", "fourme d ambert"],
    ["atsu-age", "atsu age"],
    ["baker's caramel", "baker s caramel"],
    ["papaw", "pawpaw"],
    ["pre-gel starch", "pre gel starch"], ["fuzzy gourd", "fuzzy melon"],
    ["pitaya", "dragon fruit"], ["coulommiers", "coulommier"],
    ["shrimp chips", "shrimp chip"],
    ["açaí", "açai"],
  ];
  for (const [index, [alias, canonical]] of reviewedFoodLabels.entries()) {
    const key = "reviewed-food-" + index;
    await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES($1, $2)", [key, canonical]);
    await client.query(
      "INSERT INTO substitutions(id, ingredient_id, text, diet_tags, ratio) VALUES ($1, $2, $3, $4, $5), ($6, $2, $7, $8, $9)",
      [key + "-tagged", key, "Fixture swap", '["vegan"]', "fixture ratio",
        key + "-untagged", "Other fixture swap", '[]', null],
    );
    const normalized = await lookup(canonical);
    assert.equal(normalized.direct.length, 2, canonical);
    assert.deepEqual((await lookup(alias)).direct, normalized.direct, alias);
    assert.deepEqual((await lookup(alias, "vegan")).direct.map((r) => r.id), [key + "-tagged"], alias);
    await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES($1, $2)", [key + "-exact", alias]);
    await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES($1, $2, $3)",
      [key + "-exact-result", key + "-exact", "Exact ingredient swap"]);
    assert.deepEqual((await lookup(alias)).direct.map((r) => r.id), [key + "-exact-result"], alias);
    assert.deepEqual((await lookup(alias, "vegan")).direct, [], "diet filters do not fall through an exact label");
  }

  await client.query(`
    INSERT INTO substitution_ingredients(id, ingredient) VALUES
      ('molass', 'molass'), ('sorghum-molasses', 'sorghum molass'), ('blackstrap-molasses', 'blackstrap molass'),
      ('pomegranate-molasses', 'pomegranate molass'), ('molasses-sugar', 'Molasses sugar');
    INSERT INTO substitutions (id, ingredient_id, text, ratio, diet_tags) VALUES
      ('molass-1', 'molass', 'Dark corn syrup', '1 cup per 1 cup', '[]'),
      ('molass-2', 'molass', 'Date syrup', NULL, '["vegan"]'),
      ('sorghum-1', 'sorghum-molasses', 'Sorghum-only swap', NULL, '[]'),
      ('blackstrap-1', 'blackstrap-molasses', 'Blackstrap-only swap', NULL, '[]'),
      ('pomegranate-1', 'pomegranate-molasses', 'Pomegranate-only swap', NULL, '[]'),
      ('molasses-sugar-1', 'molasses-sugar', 'Molasses sugar-only swap', NULL, '[]');
  `);
  await client.query(`
    INSERT INTO substitution_ingredients(id, ingredient) VALUES
      ('frisee-base', 'frisee'), ('friselle-base', 'friselle');
    INSERT INTO substitutions(id, ingredient_id, text) VALUES
      ('frisee-swap', 'frisee-base', 'Fixture endive'), ('friselle-swap', 'friselle-base', 'Fixture bread');
  `);
  const frisee = await lookup("frisee");
  assert.equal(frisee.ingredient, "Frisée");
  assert.deepEqual(frisee.direct.map((row) => row.id), ["frisee-swap"]);
  assert.deepEqual(frisee.direct.map((row) => row.ingredient), ["Frisée"]);
  assert.deepEqual((await lookup(" FRISÉE ")).direct, frisee.direct);
  assert.equal((await lookup("frisée")).ingredient, "Frisée");
  assert.deepEqual((await lookup("dried frisée")).direct, []);
  assert.deepEqual((await lookup("friselle")).direct.map((row) => row.id), ["friselle-swap"]);
  await client.query(`
    INSERT INTO substitution_ingredients(id, ingredient) VALUES ('frisee-exact', 'Frisée');
    INSERT INTO substitutions(id, ingredient_id, text) VALUES ('frisee-exact-swap', 'frisee-exact', 'Literal label swap');
  `);
  assert.deepEqual((await lookup("frisée")).direct.map((row) => row.id), ["frisee-exact-swap"]);
  assert.deepEqual((await lookup("frisee")).direct.map((row) => row.id), ["frisee-swap"]);

  assert.deepEqual((await lookup("Atsu‑age")).direct, (await lookup("atsu age")).direct);
  assert.deepEqual((await lookup("Baker’s caramel")).direct, (await lookup("baker s caramel")).direct);
  assert.deepEqual((await lookup("Acai")).direct, (await lookup("açai")).direct);
  for (const input of [
    "papaya", "green papaw", "curry shrimp chips", "dried shrimp", "açaí juice", "acai powder",
    "smoked atsu-age", "caramel sauce", "water chestnut powder",
    "pre-gel starch flour", "fuzzy melon powder", "frozen dragon fruit", "coulommiers rind",
  ]) assert.deepEqual((await lookup(input)).direct, [], input);

  const molasses = await lookup(" Molasses ");
  assert.equal(molasses.ingredient, "Molasses");
  assert.deepEqual(molasses.direct.map((row) => row.id), ["molass-1", "molass-2"]);
  assert.deepEqual(molasses.direct.map((row) => row.ingredient), ["Molasses", "Molasses"]);
  assert.deepEqual(molasses.direct, (await lookup("molass")).direct);
  assert.deepEqual((await lookup("molasses", "vegan")).direct.map((row) => row.id), ["molass-2"]);
  for (const [label, id] of [
    ["Sorghum molasses", "sorghum-1"], ["Blackstrap molasses", "blackstrap-1"],
    ["Pomegranate molasses", "pomegranate-1"], ["Molasses sugar", "molasses-sugar-1"],
  ]) {
    const result = await lookup(label);
    assert.equal(result.ingredient, label);
    assert.deepEqual(result.direct.map((row) => row.id), [id]);
    assert.deepEqual(result.direct.map((row) => row.ingredient), [label]);
  }
  for (const input of ["light molasses", "molasses powder", "sorghum syrup", "pomegranate molasses syrup"]) {
    assert.deepEqual((await lookup(input)).direct, [], input);
  }

  await client.query(`
    INSERT INTO substitutions(id, ingredient_id, text)
    SELECT 'molass-page-' || n, 'molass', 'Molass paged fixture ' || lpad(n::text, 2, '0')
    FROM generate_series(1, 25) n
  `);
  const molassesFirstPage = await search(pageParams("molasses"));
  assert.equal(molassesFirstPage.ingredient, "Molasses");
  assert.equal(molassesFirstPage.direct.length, 24);
  assert.ok(molassesFirstPage.directPage?.nextCursor);
  const molassesNextPage = await search(pageParams("molasses", molassesFirstPage.directPage.nextCursor));
  assert.equal(molassesNextPage.direct.length, 3);
  const allMolassesCards = [...molassesFirstPage.direct, ...molassesNextPage.direct];
  assert.equal(new Set(allMolassesCards.map((row) => row.id)).size, 27);
  assert.ok(allMolassesCards.every((row) => row.ingredient === "Molasses"));
  assert.deepEqual(Object.keys(molassesNextPage).sort(), ["direct", "directPage"]);

  for (const [label, stored, id] of [
    ["sweet onions", "sweet onion", "sweet-onion"],
    ["dried currants", "dried currant", "dried-currant"],
    ["rice crackers", "rice cracker", "rice-cracker"],
    ["potato chips", "potato chip", "potato-chip"],
    ["sesame seeds", "sesame seed", "sesame-seed"],
    ["kiwi berries", "baby kiwifruit", "baby-kiwi"],
    ["longans", "longan", "longan"],
    ["rambutans", "rambutan", "rambutan"],
    ["double-acting baking powder", "baking powder double acting", "double-acting"],
  ]) {
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)", ["combined-" + id, stored]);
    await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES($1,$2,$3)", ["combined-swap-" + id, "combined-" + id, id + " swap"]);
    assert.deepEqual((await lookup(label)).direct.map(row => row.id), ["combined-swap-" + id], label);
  }
  assert.equal((await lookup("double acting baking powder")).ingredient, "Double-acting baking powder");
  assert.deepEqual((await lookup("double-acting baking powder")).direct.map(row => row.ingredient), ["Double-acting baking powder"]);
  for (const input of [
    "single-acting baking powder", "barbecue potato chips", "black sesame seeds", "fresh currants",
    "chopped fresh parsley", "chopped fresh rosemary", "dried longans", "canned rambutans",
  ]) assert.deepEqual((await lookup(input)).direct, [], input);
  await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES('exact-sweet-onions','Sweet onions')");
  assert.deepEqual((await lookup("sweet onions")).direct, [], "not even an empty exact pantry group should fall back");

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
  assert.deepEqual(plural.related.map((row) => row.id).sort(), ["related-untagged", "reverse-eggs"], "reviewed label variants find canonical related rows, but qualified sources stay related");
  assert.deepEqual((await lookup("eggs", "vegan")).direct.map((row) => row.id), ["e2"], "alias fallback preserves dietary filtering");
  assert.equal("directPage" in singular, false, "non-opt-in response retains the previous shape");
  const first = await search(pageParams("egg"));
  assert.deepEqual(first.direct, singular.direct);
  assert.deepEqual(first.related, singular.related);
  assert.ok(first.directPage?.nextCursor);
  const firstCursor = first.directPage.nextCursor;
  const displayed = first.direct.map((row) => row.id);
  let next: string | null = firstCursor;
  const pageSizes = [first.direct.length];
  while (next) {
    assert.ok(pageSizes.length < 8, "pagination must terminate");
    const page = await search(pageParams("egg", next));
    assert.deepEqual(Object.keys(page).sort(), ["direct", "directPage"], "continuations never query or append related results");
    displayed.push(...page.direct.map((row) => row.id));
    pageSizes.push(page.direct.length);
    assert.equal(page.directPage?.limited, false);
    next = page.directPage?.nextCursor ?? null;
  }
  assert.deepEqual(pageSizes, [24, 24, 24, 24, 24, 12]);
  assert.equal(new Set(displayed).size, 132);
  assert.ok(displayed.includes("e2"), "an old swap outside the top 100 is reachable");
  assert.deepEqual((await search(pageParams("eggs", undefined, "vegan"))).direct.map((row) => row.id), ["e2"]);
  for (const bad of [pageParams("egg", "24.bad"), pageParams("egg", `1024.${"a".repeat(64)}`), pageParams("egg", `25.${"a".repeat(64)}`)]) {
    assert.equal((await request(bad)).status, 400);
  }
  assert.equal((await request(pageParams("eggs", firstCursor))).status, 409);
  assert.equal((await request(pageParams("egg", firstCursor, "vegan"))).status, 409);
  await client.query("UPDATE substitutions SET ratio = '1 tsp per 1 tsp' WHERE id = 'e2'");
  assert.equal((await request(pageParams("egg", firstCursor))).status, 409, "a ranking change before the cursor requires restarting");
  const changed = await search(pageParams("egg"));
  assert.equal(changed.direct[0].id, "e2");
  assert.ok(changed.directPage?.nextCursor);
  const afterChange = await search(pageParams("egg", changed.directPage.nextCursor));
  assert.ok(afterChange.direct.some((row) => row.id === first.direct.at(-1)?.id), "previously visible swap is recoverable after dropping to rank 25");

  // The SQL and JS dedup passes are intentionally not identical: inner
  // whitespace collapses only in JS. More than one SQL window can collapse.
  await client.query(`
    INSERT INTO substitution_ingredients (id, ingredient) VALUES ('dup-spaces', 'Duplicate spaces');
    INSERT INTO substitutions (id, ingredient_id, text)
      SELECT 'duplicate-space-' || n, 'dup-spaces', 'A' || repeat(' ', n) || 'copy' FROM generate_series(1, 130) n;
    INSERT INTO substitutions (id, ingredient_id, text)
      SELECT 'unique-space-' || n, 'dup-spaces', 'Z unique ' || lpad(n::text, 4, '0') FROM generate_series(1, 1040) n;
  `);
  assert.equal((await lookup("duplicate spaces")).direct.length, 1, "legacy SQL window remains unchanged");
  const withDuplicates = await search(pageParams("duplicate spaces"));
  assert.equal(withDuplicates.direct.length, 24);
  assert.equal(withDuplicates.direct.filter((row) => row.id.startsWith("duplicate-space-")).length, 1);
  const capIds = new Set<string>();
  let capPage = withDuplicates;
  let iterations = 0;
  while (true) {
    assert.ok(++iterations <= 43, "bounded catalog window");
    for (const row of capPage.direct) {
      assert.ok(!capIds.has(row.id), "never repeat an earlier display card");
      capIds.add(row.id);
    }
    const cursor = capPage.directPage?.nextCursor;
    if (!cursor) break;
    assert.equal(capPage.directPage?.limited, false);
    capPage = await search(pageParams("duplicate spaces", cursor));
  }
  assert.equal(capIds.size, 895);
  assert.equal(capPage.directPage?.limited, true, "explicitly report the final bounded page as incomplete");
  await client.query(`
    INSERT INTO substitution_ingredients (id, ingredient) VALUES ('one-display', 'One display card');
    INSERT INTO substitutions (id, ingredient_id, text)
      SELECT 'copy-only-' || n, 'one-display', 'A' || repeat(' ', n) || 'copy' FROM generate_series(1, 1024) n;
    INSERT INTO substitutions (id, ingredient_id, text) VALUES ('one-excluded', 'one-display', 'Z additional swap');
  `);
  const singleCapped = await search(pageParams("one display card"));
  assert.equal(singleCapped.direct.length, 1);
  assert.deepEqual(singleCapped.directPage, { nextCursor: null, limited: true },
    "surface a reached scan limit even when the first page contains only one display card");
  assert.equal((await lookup("egg whites")).ingredient, null, "do not generalize to culinary qualifiers");
  for (const [input, expected] of [
    ["brown-sugar", "sugar-direct"], ["all-purpose flour", "flour-direct"],
    ["all‑purpose flour", "flour-direct"], ["chicken breasts", "chicken-direct"], ["tomatoes", "tomato-direct"],
    ["tomatillos", "tomatillo-direct"], ["tortilla chips", "tc-direct"], ["Jute leaves", "jute-direct"], ["Amaranth leaves", "amaranth-direct"], ["dried apples", "dried-apple-direct"],
    ["lime tortilla chips", "tc-flavored-direct"], ["canned tuna", "canned-tuna-direct"],
    ["scallions", "scallion-direct"], ["green onions", "green-onion-direct"],
    ["  BICARBONATE   OF  SODA ", "soda-direct"], ["confectioner's sugar", "confsugar-direct"],
    ["confectioners’ sugar", "confsugar-direct"],
    ["salted butter", "salted-direct"], ["unsalted butter", "unsalted-direct"], ["cilantro", "cilantro-direct"],
    ["coriander", "coriander-direct"], ["baking powder", "powder-direct"], ["cornstarch", "corn-direct"],
    ["corn starch", "corn-space-direct"],
  ]) {
    assert.deepEqual((await lookup(input)).direct.map((row) => row.id), [expected], input);
  }
  for (const qualifier of ["chicken breast cooked", "tomatoes sun dried", "unsalted vegan butter", "coriander leaves", "green tomatillos", "chili tortilla chips", "fresh tuna", "dried jute leaves", "jute leaves powder", "dried amaranth leaves", "amaranth seeds", "fresh apples"]) {
    assert.equal((await lookup(qualifier)).ingredient, null, qualifier);
  }
  assert.deepEqual((await lookup("brown-sugar", "vegan")).direct, [], "a mapped source still cannot imply dietary tags");
  assert.deepEqual((await lookup("tortilla chips", "vegan")).direct, [], "the plurality fallback does not add diet tags");
  assert.ok((await lookup("tortilla chips")).related.some((row) => row.id === "tc-reverse"), "reverse rows stay related");
  assert.deepEqual((await lookup("jute leaves")).direct, (await lookup("jute leaf")).direct);
  assert.deepEqual((await lookup("jute leaves", "vegan")).direct, []);
  assert.ok((await lookup("jute leaves")).related.some((row) => row.id === "jute-reverse"));
  for (const [plural, singular] of [["amaranth leaves", "amaranth leaf"], ["dried apples", "dried apple"]]) {
    assert.deepEqual((await lookup(plural)).direct, (await lookup(singular)).direct);
    assert.deepEqual((await lookup(plural, "vegan")).direct, []);
  }
  assert.ok((await lookup("amaranth leaves")).related.some((row) => row.id === "amaranth-reverse"));
  await client.query(`
    INSERT INTO substitutions (id, ingredient_id, text, ratio, signature, context, components, method) VALUES
      ('bael-mangosteen', 'bael', 'ripe mangosteen segments', '1 cup per 1 cup', 'ripe mangosteen segments', '', '[]', '{}'),
      ('bael-litchis', 'bael', 'ripe peeled litchis', '', 'ripe peeled litchis', '', '[]', '{}'),
      ('bael-other', 'bael', 'Another formulation not reviewed for the ripe query', '1:1', '', '', '[]', '{}'),
      ('bael-other-context', 'bael', 'ripe mangosteen segments', '', 'ripe mangosteen segments', 'tart chutney', '[]', '{}'),
      ('bael-other-compound', 'bael', 'ripe peeled litchis', '', 'ripe peeled litchis', '', '[{"item":"lime zest"}]', '{}'),
      ('bael-other-method', 'bael', 'ripe peeled litchis', '', 'ripe peeled litchis', '', '[]', '{"action":"boil"}'),
      ('bael-other-signature', 'bael', 'ripe peeled litchis', '2 cups per 1 cup', 'another preparation identity', '', '[]', '{}'),
      ('milk-bael-other', 'm', 'bael fruit', NULL, '', '', '[]', '{}');
    INSERT INTO substitutions (id, ingredient_id, text, context, method) VALUES
      ('b-fmt-2', 'bm', '1 cup milk + 1 tablespoon lemon juice or white vinegar, stand for 5–10 min (baking)', 'baking', '{"action":"stand"}'),
      ('b-fmt-1', 'bm', '1.0 cup milk + 1.0 tablespoon lemon juice or white vinegar, stand for 5–10 min (baking)', 'baking', '{"action":"stand"}'),
      ('b-fmt-context', 'bm', '1.0 cup milk + 1.0 tablespoon lemon juice or white vinegar, stand for 5–10 min (baking)', 'drinks', '{"action":"stand"}');
  `);
  const ripeBael = await lookup(" RIPE  BAEL FRUIT ");
  assert.equal(ripeBael.ingredient, "Ripe bael fruit");
  assert.deepEqual(ripeBael.direct.map((row) => row.id).sort(), ["bael-litchis", "bael-mangosteen"]);
  assert.deepEqual(ripeBael.related, [], "do not widen related search to the unqualified source");
  assert.deepEqual((await lookup("bael fruit")).direct.map((row) => row.id).sort(),
    ["bael-litchis", "bael-mangosteen", "bael-other", "bael-other-compound", "bael-other-context", "bael-other-method", "bael-other-signature"],
    "the generic query retains unmatched signatures and other conditions, components and preparations");
  assert.equal((await lookup("ripe bael fruit", "vegan")).direct.length, 0, "a qualifier never implies dietary tags");
  for (const input of ["unripe bael fruit", "very ripe bael fruit", "ripe bael fruit pulp"]) {
    assert.deepEqual((await lookup(input)).direct, [], input);
  }
  const reformatted = (await lookup("buttermilk")).direct.map((row) => row.id).sort();
  assert.deepEqual(reformatted, ["b-fmt-2", "b-fmt-context", "b1", "b2", "b3"],
    "collapse only formatting-only duplicates; preserve a distinct context, even with identical ingredients");
  await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES ('exact-ripe-bael', 'Ripe Bael Fruit')");
  await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES ('bael-exact-direct', 'exact-ripe-bael', 'Dedicated catalog group')");
  assert.deepEqual((await lookup("ripe bael fruit")).direct.map((row) => row.id), ["bael-exact-direct"]);
  await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES ('exact-hyphen', 'Brown-sugar')");
  await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES ('exact-hyphen-direct', 'exact-hyphen', 'Different exact catalog grouping')");
  assert.deepEqual((await lookup("brown-sugar")).direct.map((row) => row.id), ["exact-hyphen-direct"],
    "exact hyphenated catalog names still take precedence");
  await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES ('exact-tlo', 'Tomatillos'), ('exact-tc', 'Tortilla chips'), ('exact-jute', 'Jute leaves'), ('exact-amaranth', 'Amaranth leaves'), ('exact-dried-apple', 'Dried apples')");
  await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES ('tlo-exact-direct', 'exact-tlo', 'Exact plural source swap'), ('tc-exact-direct', 'exact-tc', 'Another exact plural source swap'), ('jute-exact-direct', 'exact-jute', 'Exact jute source swap'), ('amaranth-exact-direct', 'exact-amaranth', 'Exact amaranth source swap'), ('dried-apple-exact-direct', 'exact-dried-apple', 'Exact dried apple source swap')");
  assert.deepEqual((await lookup("tomatillos")).direct.map((row) => row.id), ["tlo-exact-direct"]);
  assert.deepEqual((await lookup("tortilla chips")).direct.map((row) => row.id), ["tc-exact-direct"]);
  assert.deepEqual((await lookup("jute leaves")).direct.map((row) => row.id), ["jute-exact-direct"]);
  assert.deepEqual((await lookup("amaranth leaves")).direct.map((row) => row.id), ["amaranth-exact-direct"]);
  assert.deepEqual((await lookup("dried apples")).direct.map((row) => row.id), ["dried-apple-exact-direct"]);
  await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES ('exact-molasses', 'MOLASSES')");
  assert.deepEqual((await lookup("molasses")).direct, [], "an exact ingredient owns the query even if it has no swaps");
  await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES ('exact-molasses-1', 'exact-molasses', 'Exact source swap')");
  await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES ('exact-sorghum-molasses', 'Sorghum Molasses')");
  assert.deepEqual((await lookup("sorghum molasses")).direct, [], "qualified exact matches also take precedence over aliases");
  const exactMolasses = await lookup("molasses");
  assert.equal(exactMolasses.ingredient, "MOLASSES");
  assert.deepEqual(exactMolasses.direct.map((row) => row.id), ["exact-molasses-1"]);

  await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES ('exact-eggs', 'Eggs')");
  await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES ('eggs-direct', 'exact-eggs', 'Exact source swap')");
  assert.deepEqual((await lookup("eggs")).direct.map((row) => row.id), ["eggs-direct"], "exact catalog names take precedence over the alias");

  await client.query(`
    INSERT INTO substitution_ingredients (id, ingredient) VALUES
      ('clam-review', 'Clam'), ('mahi-review', 'Mahi mahi'), ('dcran-review', 'Dried cranberry');
    INSERT INTO substitutions (id, ingredient_id, text, diet_tags) VALUES
      ('clam-reviewed', 'clam-review', 'Cockle', '[]'),
      ('mahi-reviewed', 'mahi-review', 'Swordfish', '[]'),
      ('dcran-reviewed', 'dcran-review', 'Dried blueberry', '["vegan"]');
  `);
  assert.deepEqual((await lookup("clams")).direct.map((row) => row.id), ["clam-reviewed"]);
  assert.deepEqual((await lookup("mahi-mahi")).direct.map((row) => row.id), ["mahi-reviewed"]);
  assert.deepEqual((await lookup("dried cranberries", "vegan")).direct.map((row) => row.id), ["dcran-reviewed"]);
  assert.deepEqual((await lookup("clams", "vegan")).direct, []);
  assert.deepEqual((await lookup("canned clams")).direct, []);
  await client.query(`
    INSERT INTO substitution_ingredients (id, ingredient) VALUES ('clams-exact', 'Clams');
    INSERT INTO substitutions (id, ingredient_id, text) VALUES ('clam-exact-only', 'clams-exact', 'Exact label swap');
  `);
  assert.deepEqual((await lookup("clams")).direct.map((row) => row.id), ["clam-exact-only"]);

});
