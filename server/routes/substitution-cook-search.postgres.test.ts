import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { substitutions } from "../../shared/schema";
import { findCookSwaps, findSubstitutions } from "./substitutions";

type Components = typeof substitutions.$inferSelect.components;
type Row = { components: Components; id: string; ingredient: string; text: string; ratio: string | null; dietTags: string[] };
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
      diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]', provenance jsonb NOT NULL DEFAULT '[]', variants jsonb NOT NULL DEFAULT '[]'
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
  app.get("/api/legacy-substitutions", async (req, res, next) => {
    try {
      await findSubstitutions(drizzle(client) as unknown as Parameters<typeof findSubstitutions>[0], req, res);
    } catch (err) {
      next(err);
    }
  });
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

  {
    // These exact fixture IDs represent unqualified imports, not curated rows.
    const unqualified = [
      {"id":"eba3e7fa-538a-4c7d-9bc4-b3258e6e6c09","ingredientId":"37a52fbb-9204-4fa9-8408-f66105cb0451","text":"dinner roll (general)","signature":"onion flake => dinner roll | context:general","context":"general","components":[{"item":"dinner roll"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e88bced1","ingredient_processed_id":"7e131183","substitution_original_id":"6bd05a52","substitution_processed_id":"7a6523db"}]},
      {"id":"e20d1bd1-73d3-4b45-9ee2-a79821fa8ea6","ingredientId":"e8bad132-2c4d-4fe4-9d51-73c702b8609e","text":"strawberry (general)","signature":"pretzel => strawberry | context:general","context":"general","components":[{"item":"strawberry"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"08cd6a97","ingredient_processed_id":"9f6a443a","substitution_original_id":"83aef3b3","substitution_processed_id":"9113d6a0"}]},
    ];
    const cases = [["onion flake", "dinner roll", "onion powder"], ["pretzel", "strawberry", "potato chip"]] as const;
    for (const [idx, [source, dest, valid]] of cases.entries()) {
      const row = unqualified[idx];
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2),($3,$4)", [row.ingredientId, source, `orthography-reverse-${idx}`, dest]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,components,provenance,ratio) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,'')",
        [row.id, row.ingredientId, row.text, row.signature, row.context, JSON.stringify(row.components), JSON.stringify(row.provenance)]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,ratio) VALUES ($1,$2,$3,'Fixture amount'),($4,$5,$6,'')",
        [`orthography-valid-${idx}`, row.ingredientId, valid, `orthography-other-${idx}`, `orthography-reverse-${idx}`, source]);
      assert.deepEqual((await lookup(source)).direct.map(r => r.id), [`orthography-valid-${idx}`]);
      const reverse = await lookup(dest);
      assert.ok(!reverse.related.some(r => r.id === row.id));
      assert.ok(reverse.direct.some(r => r.id === `orthography-other-${idx}`));
      const legacy = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/legacy-substitutions?` +
        new URLSearchParams({ ingredient: source }));
      assert.equal(legacy.status, 200);
      const payload = JSON.stringify(await legacy.json());
      assert.ok(!payload.includes(row.id));
      assert.ok(payload.includes(`orthography-valid-${idx}`));
      await client.query("UPDATE substitutions SET method=$1::jsonb WHERE id=$2", [JSON.stringify({ action: "Reviewed fixture" }), row.id]);
      assert.ok((await lookup(source)).direct.some(r => r.id === row.id));
      await client.query("DELETE FROM substitutions WHERE id=ANY($1::text[])", [[row.id, `orthography-valid-${idx}`, `orthography-other-${idx}`]]);
      await client.query("DELETE FROM substitution_ingredients WHERE id=ANY($1::text[])", [[row.ingredientId, `orthography-reverse-${idx}`]]);
    }

    const aliases = [
      ["baker's caramel", "baker s caramel"], ["betel leaves", "betel leaf"],
      ["pate de foie gras", "pâté de foie gras"], ["plantains", "plantain"],
    ] as const;
    for (const [idx, [input, canonical]] of aliases.entries()) {
      const owner = `orthography-alias-${idx}`;
      const swap = `orthography-swap-${idx}`;
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner,canonical]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES ($1,$2,'Fixture alias swap',$3::jsonb)", [swap,owner,JSON.stringify(["vegan"])]);
      assert.deepEqual((await lookup(input)).direct.map(r => r.id), [swap]);
      assert.deepEqual((await lookup(input,"vegan")).direct.map(r => r.id), [swap]);
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner+"-exact",input]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,'Fixture exact swap')", [swap+"-exact",owner+"-exact"]);
      assert.deepEqual((await lookup(input)).direct.map(r => r.id), [swap+"-exact"]);
      assert.deepEqual((await lookup(input,"vegan")).direct, []);
      await client.query("DELETE FROM substitutions WHERE id=ANY($1::text[])", [[swap,swap+"-exact"]]);
      await client.query("DELETE FROM substitution_ingredients WHERE id=ANY($1::text[])", [[owner,owner+"-exact"]]);
    }
    for (const query of ["betel nut", "dried betel leaves", "plantain chips", "green plantains", "duck pâté"]) {
      assert.deepEqual((await lookup(query)).direct, [], query);
    }
  }

  // Existing JSONB supports both numeric amounts and exact culinary display strings.
  // Neither the score nor the Cook response may discard or coerce a measured range.
  {
    const components: Components = [
      { item: "Fixture spice", amount: "⅛–¼", unit: "tsp" },
      { item: "Fixture liquid", amount: 0.5, unit: "cup" },
    ];
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ('fixture-amount-contract','Fixture measure blend')");
    await client.query(`INSERT INTO substitutions(id,ingredient_id,text,components) VALUES
      ('fixture-amount-measured','fixture-amount-contract','Z measured blend',$1::jsonb),
      ('fixture-amount-unmeasured','fixture-amount-contract','A unmeasured blend','[{"item":"Fixture control"}]')`,
      [JSON.stringify(components)]);
    const direct=(await lookup("Fixture measure blend")).direct;
    assert.deepEqual(direct.map(x=>x.id),["fixture-amount-measured","fixture-amount-unmeasured"]);
    assert.deepEqual(direct[0].components,components);
  }


  {
    await client.query(`
      INSERT INTO substitution_ingredients(id,ingredient) VALUES ('fixture-landjager','landjager');
      INSERT INTO substitutions(id,ingredient_id,text,diet_tags)
        VALUES ('fixture-landjager-swap','fixture-landjager','Fixture swap','["vegetarian"]');
    `);
    for (const q of ["landjager", "landjäger", "landjaeger"]) {
      assert.deepEqual((await lookup(q)).direct.map(r=>r.id),["fixture-landjager-swap"]);
      assert.deepEqual((await lookup(q,"vegetarian")).direct.map(r=>r.id),["fixture-landjager-swap"]);
      assert.deepEqual((await lookup(q,"vegan")).direct,[]);
    }
    assert.deepEqual((await lookup("smoked landjäger")).direct,[]);
    assert.deepEqual((await lookup("thüringer")).direct,[]);
    await client.query(`
      INSERT INTO substitution_ingredients(id,ingredient) VALUES ('fixture-landjager-exact','Landjäger');
      INSERT INTO substitutions(id,ingredient_id,text) VALUES
        ('fixture-landjager-exact-swap','fixture-landjager-exact','Curated exact swap');
    `);
    assert.deepEqual((await lookup("landjäger")).direct.map(r=>r.id),["fixture-landjager-exact-swap"]);
    assert.deepEqual((await lookup("landjäger","vegetarian")).direct,[]);
    assert.deepEqual((await lookup("landjaeger")).direct.map(r=>r.id),["fixture-landjager-swap"]);
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-landjager-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-landjager%';
    `);
  }


  {
    for (const canonical of ["sbrinz", "saanen", "emmental", "grana padano"]) {
      const owner = "fixture-cheese-name-" + canonical.replaceAll(" ", "-");
      const row = owner + "-swap";
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner,canonical]);
      await client.query(`INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES ($1,$2,'Review fixture swap','["vegetarian"]')`, [row,owner]);
      for (const q of [canonical,canonical+" cheese"]) {
        assert.deepEqual((await lookup(q)).direct.map(r=>r.id),[row]);
        assert.deepEqual((await lookup(q,"vegetarian")).direct.map(r=>r.id),[row]);
        assert.deepEqual((await lookup(q,"vegan")).direct,[]);
      }
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner+"-exact",canonical+" cheese"]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,'Distinct labelled swap')", [row+"-exact",owner+"-exact"]);
      assert.deepEqual((await lookup(canonical+" cheese")).direct.map(r=>r.id),[row+"-exact"]);
      assert.deepEqual((await lookup(canonical+" cheese","vegetarian")).direct,[]);
      assert.deepEqual((await lookup(canonical)).direct.map(r=>r.id),[row]);
    }
    for (const q of ["aged sbrinz cheese", "grated grana padano cheese", "taleggio cheese", "gouda cheese"]) {
      assert.deepEqual((await lookup(q)).direct,[]);
    }
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-cheese-name-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-cheese-name-%';
    `);
  }

  {
    for (const [canonical, words] of [["aioli", ["aïoli"]], ["crepe", ["crêpe", "crêpes", "crepes"]]] as const) {
      const owner = "fixture-accent-" + canonical;
      const row = owner + "-swap";
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner,canonical]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,'Fixture swap')", [row,owner]);
      for (const q of [canonical,...words]) assert.deepEqual((await lookup(q)).direct.map(r=>r.id),[row]);
    }
    assert.deepEqual((await lookup("garlic aïoli")).direct,[]);
    assert.deepEqual((await lookup("buckwheat crêpes")).direct,[]);
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-accent-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-accent-%';
    `);
  }

  {
    const reviewed = [["refried beans", "refried bean"], ["black beans", "black bean"], ["pinto beans", "pinto bean"], ["navy beans", "navy bean"], ["chickpeas", "chickpea"], ["mung beans", "mung bean"], ["green lentils", "green lentil"], ["adzuki beans", "adzuki bean"]];
    for (const [i,[plural,canonical]] of reviewed.entries()) {
      const owner = "fixture-legume-" + i, swap = owner + "-swap";
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner,canonical]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES($1,$2,'Fixture reviewed swap',$3::jsonb)", [swap,owner,JSON.stringify(['vegan'])]);
      for (const word of [plural,canonical]) {
        assert.deepEqual((await lookup(word)).direct.map(r=>r.id),[swap]);
        assert.deepEqual((await lookup(word,"vegan")).direct.map(r=>r.id),[swap]);
        assert.deepEqual((await lookup(word,"dairy-free")).direct,[]);
      }
    }
    await client.query(`
      INSERT INTO substitution_ingredients(id,ingredient) VALUES
        ('fixture-legume-exact','Black beans'),('fixture-legume-qualified','Canned chickpeas');
      INSERT INTO substitutions(id,ingredient_id,text) VALUES
        ('fixture-legume-exact-swap','fixture-legume-exact','Curated exact swap'),
        ('fixture-legume-qualified-swap','fixture-legume-qualified','Curated canned swap');
    `);
    assert.deepEqual((await lookup("black beans")).direct.map(r=>r.id),["fixture-legume-exact-swap"]);
    assert.deepEqual((await lookup("black beans","vegan")).direct,[], "filters cannot redirect to the singular");
    assert.deepEqual((await lookup("canned chickpeas")).direct.map(r=>r.id),["fixture-legume-qualified-swap"]);
    assert.deepEqual((await lookup("refried black beans")).direct,[]);
    assert.deepEqual((await lookup("split peas")).direct,[]);
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-legume-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-legume-%';
    `);
  }


  {
    await client.query(`
      INSERT INTO substitution_ingredients(id,ingredient) VALUES ('fixture-donut','Donut'), ('fixture-doughnut-holes','Doughnut holes');
      INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES
        ('fixture-donut-swap','fixture-donut','Muffin','["vegetarian"]'),
        ('fixture-hole-swap','fixture-doughnut-holes','Small fritter','[]');
    `);
    for (const q of ["donut", "donuts", "doughnut", "doughnuts"]) {
      assert.deepEqual((await lookup(q)).direct.map(row=>row.id), ["fixture-donut-swap"]);
      assert.deepEqual((await lookup(q,"vegetarian")).direct.map(row=>row.id), ["fixture-donut-swap"]);
      assert.deepEqual((await lookup(q,"vegan")).direct, []);
    }
    assert.deepEqual((await lookup("doughnut holes")).direct.map(row=>row.id), ["fixture-hole-swap"]);
    assert.deepEqual((await lookup("cake doughnut")).direct, []);
    await client.query(`
      INSERT INTO substitution_ingredients(id,ingredient) VALUES ('fixture-exact-doughnut','Doughnut');
      INSERT INTO substitutions(id,ingredient_id,text) VALUES ('fixture-exact-doughnut-swap','fixture-exact-doughnut','Curated exact swap');
    `);
    assert.deepEqual((await lookup("doughnut")).direct.map(row=>row.id), ["fixture-exact-doughnut-swap"]);
    assert.deepEqual((await lookup("doughnut","vegetarian")).direct, [], "diet filters must not fall through an exact label");
    assert.deepEqual((await lookup("donuts")).direct.map(row=>row.id), ["fixture-donut-swap"]);
    await client.query(`
      DELETE FROM substitutions WHERE id IN ('fixture-donut-swap','fixture-hole-swap','fixture-exact-doughnut-swap');
      DELETE FROM substitution_ingredients WHERE id IN ('fixture-donut','fixture-doughnut-holes','fixture-exact-doughnut');
    `);
  }
  const pageParams = (q: string, cursor?: string, diet?: string) => {
    const params = paramsFor(q, diet);
    params.set("directPages", "1");
    if (cursor) params.set("directCursor", cursor);
    return params;
  };

  {
    await client.query(`
      INSERT INTO substitution_ingredients(id,ingredient) VALUES
        ('fixture-half-base','Half-and-half'), ('fixture-half-cream','Half and half cream');
      INSERT INTO substitutions(id,ingredient_id,text,diet_tags)
        SELECT 'fixture-half-swap-' || n, 'fixture-half-base', 'Half fixture swap ' || n,
          CASE WHEN n = 27 THEN '["vegetarian"]'::jsonb ELSE '[]'::jsonb END
        FROM generate_series(1, 30) n;
      INSERT INTO substitutions(id,ingredient_id,text) VALUES
        ('fixture-half-cream-swap','fixture-half-cream','Distinct cream fixture swap');
    `);
    const canonical = await search(pageParams("half-and-half"));
    assert.equal(canonical.direct.length, 24);
    assert.ok(canonical.directPage?.nextCursor);
    const remainder = await search(pageParams("half-and-half", canonical.directPage.nextCursor));
    assert.equal(remainder.direct.length, 6);
    assert.equal(remainder.directPage?.nextCursor, null);
    const all = [...canonical.direct, ...remainder.direct].map(row => row.id);
    assert.equal(new Set(all).size, 30);
    for (const q of ["half and half", "half & half"]) {
      const first = await search(pageParams(q));
      assert.equal(first.ingredient, canonical.ingredient);
      assert.ok(first.directPage?.nextCursor);
      const second = await search(pageParams(q, first.directPage.nextCursor));
      assert.equal(second.directPage?.nextCursor, null);
      assert.deepEqual([...first.direct, ...second.direct].map(row => row.id), all);
      assert.equal((await request(pageParams(q, canonical.directPage.nextCursor))).status, 409);
      assert.deepEqual((await lookup(q, "vegetarian")).direct.map(row => row.id), ["fixture-half-swap-27"]);
      assert.deepEqual((await lookup(q, "vegan")).direct, []);
    }
    for (const q of ["fat-free half and half", "fat-free half & half"]) {
      assert.deepEqual((await lookup(q)).direct, []);
    }
    assert.deepEqual((await lookup("half and half cream")).direct.map(row => row.id), ["fixture-half-cream-swap"]);
    await client.query(`
      INSERT INTO substitution_ingredients(id,ingredient) VALUES ('fixture-half-exact','Half & half');
      INSERT INTO substitutions(id,ingredient_id,text) VALUES
        ('fixture-half-exact-swap','fixture-half-exact','Curated exact swap');
    `);
    assert.deepEqual((await lookup("half & half")).direct.map(row => row.id), ["fixture-half-exact-swap"]);
    assert.deepEqual((await lookup("half & half", "vegetarian")).direct, []);
    assert.deepEqual((await lookup("half and half", "vegetarian")).direct.map(row => row.id), ["fixture-half-swap-27"]);
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-half-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-half-%';
    `);
  }

  {
    for (const [singular, plural] of [
      ["quince", "quinces"], ["granny smith apple", "granny smith apples"],
      ["pippin apple", "pippin apples"], ["ramp", "ramps"],
    ]) {
      const owner = "fixture-fruit-ramp-" + singular.replaceAll(" ", "-");
      const row = owner + "-swap";
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner, singular]);
      await client.query(`INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES ($1,$2,'Fixture swap','["vegan"]')`, [row, owner]);
      for (const q of [singular, plural]) {
        assert.deepEqual((await lookup(q)).direct.map(r => r.id), [row]);
        assert.deepEqual((await lookup(q, "vegan")).direct.map(r => r.id), [row]);
        assert.deepEqual((await lookup(q, "gluten-free")).direct, []);
      }
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner + "-exact", plural]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,'Distinct exact swap')",
        [row + "-exact", owner + "-exact"]);
      assert.deepEqual((await lookup(plural)).direct.map(r => r.id), [row + "-exact"]);
      assert.deepEqual((await lookup(plural, "vegan")).direct, []);
      assert.deepEqual((await lookup(singular, "vegan")).direct.map(r => r.id), [row]);
    }
    for (const q of ["quince paste", "cooked quinces", "green apples", "pickled ramps", "wild leeks"]) {
      assert.deepEqual((await lookup(q)).direct, []);
    }
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-fruit-ramp-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-fruit-ramp-%';
    `);
  }

  {
    for (const [singular, plural, limit] of [
      ["parsnip", "parsnips", 3], ["potato", "potatoes", 30],
      ["sweet potato", "sweet potatoes", 26], ["poppy seed", "poppy seeds", 4],
    ] as const) {
      const owner = "fixture-veg-spelling-" + singular.replaceAll(" ", "-");
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner, singular]);
      await client.query(`
        INSERT INTO substitutions(id,ingredient_id,text,diet_tags)
        SELECT $1 || '-swap-' || n, $1, 'Fixture vegetable swap ' || n,
          CASE WHEN n = 1 THEN '["vegan"]'::jsonb ELSE '[]'::jsonb END
        FROM generate_series(1, $2::int) n
      `, [owner, limit]);
      const ordered = async (q: string) => {
        const first = await search(pageParams(q));
        const rows = first.direct.map(r => r.id);
        assert.equal(first.ingredient, singular);
        assert.equal(first.directPage?.limited, false);
        if (limit > 24) {
          assert.equal(rows.length, 24);
          assert.ok(first.directPage?.nextCursor);
          const second = await search(pageParams(q, first.directPage.nextCursor));
          assert.equal(second.directPage?.nextCursor, null);
          rows.push(...second.direct.map(r => r.id));
        } else {
          assert.equal(first.directPage?.nextCursor, null);
        }
        assert.equal(new Set(rows).size, limit);
        return rows;
      };
      assert.deepEqual(await ordered(plural), await ordered(singular));
      assert.deepEqual((await lookup(plural, "vegan")).direct.map(r => r.id), [owner + "-swap-1"]);
      assert.deepEqual((await lookup(plural, "gluten-free")).direct, []);
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner + "-exact", plural]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,'Distinct exact swap')",
        [owner + "-exact-swap", owner + "-exact"]);
      assert.deepEqual((await lookup(plural)).direct.map(r => r.id), [owner + "-exact-swap"]);
      assert.deepEqual((await lookup(plural, "vegan")).direct, []);
      assert.deepEqual((await lookup(singular, "vegan")).direct.map(r => r.id), [owner + "-swap-1"]);
    }
    for (const q of ["potato flour", "potato chips", "mashed potatoes", "sweet potato flour",
      "candied sweet potatoes", "white poppy seeds", "pickled parsnips"]) {
      assert.deepEqual((await lookup(q)).direct, []);
    }
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-veg-spelling-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-veg-spelling-%';
    `);
  }

  {
    for (const [plural, singular] of [["pawpaws", "pawpaw"], ["papayas", "papaya"], ["pine nuts", "pine nut"], ["pumpkin seeds", "pumpkin seed"], ["lupini beans", "lupini bean"], ["cannellini beans", "cannellini bean"], ["pork rinds", "pork rind"]] as const) {
      const owner = "fixture-produce-pantry-" + singular.replaceAll(" ", "-");
      const row = owner + "-swap";
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner, singular]);
      await client.query(`INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES ($1,$2,'Fixture swap','["vegetarian"]')`,[row,owner]);
      assert.deepEqual((await lookup(plural)).direct.map(r => r.id), [row]);
      assert.deepEqual((await lookup(plural, "vegetarian")).direct.map(r => r.id), [row]);
      assert.deepEqual((await lookup(plural, "vegan")).direct, []);
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner + "-exact", plural]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,'Curated exact swap')", [row + "-exact", owner + "-exact"]);
      assert.deepEqual((await lookup(plural)).direct.map(r => r.id), [row + "-exact"]);
      assert.deepEqual((await lookup(plural, "vegetarian")).direct, []);
      assert.deepEqual((await lookup(singular, "vegetarian")).direct.map(r => r.id), [row]);
    }
    for (const q of ["papaw", "papaws", "dried lupini beans", "salted pumpkin seeds", "toasted pine nuts",
      "fried pork rinds", "papaya purée"]) {
      assert.deepEqual((await lookup(q)).direct, []);
    }
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-produce-pantry-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-produce-pantry-%';
    `);
  }

  {
    const rowsByQuery = new Map<string, string[]>();
    for (const [plural, singular] of [["turnips", "turnip"], ["rutabagas", "rutabaga"], ["beets", "beet"], ["beetroots", "beetroot"], ["daikon radishes", "daikon radish"], ["radishes", "radish"], ["celery roots", "celery root"], ["collard greens", "collard green"], ["mustard greens", "mustard green"], ["water chestnuts", "water chestnut"], ["cucumbers", "cucumber"], ["pickling cucumbers", "pickling cucumber"]] as const) {
      const owner = "fixture-garden-spelling-" + singular.replaceAll(" ", "-");
      const count = singular === "cucumber" ? 27 : 2;
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner, singular]);
      await client.query(`
        INSERT INTO substitutions(id,ingredient_id,text,diet_tags)
        SELECT $1 || '-swap-' || n, $1, 'Fixture ' || $1 || ' swap ' || n,
          CASE WHEN n = 1 THEN '["vegetarian"]'::jsonb ELSE '[]'::jsonb END
        FROM generate_series(1, $2::int) n
      `, [owner, count]);
      rowsByQuery.set(plural, [owner + "-swap-1"]);
    }
    for (const [plural, singular] of [["turnips", "turnip"], ["rutabagas", "rutabaga"], ["beets", "beet"], ["beetroots", "beetroot"], ["daikon radishes", "daikon radish"], ["radishes", "radish"], ["celery roots", "celery root"], ["collard greens", "collard green"], ["mustard greens", "mustard green"], ["water chestnuts", "water chestnut"], ["cucumbers", "cucumber"], ["pickling cucumbers", "pickling cucumber"]] as const) {
      const first = await search(pageParams(singular));
      assert.equal(first.ingredient, singular);
      const alternate = await search(pageParams(plural));
      assert.equal(alternate.ingredient, singular);
      assert.deepEqual(alternate.direct, first.direct);
      assert.deepEqual((await lookup(plural, "vegetarian")).direct.map(r => r.id), rowsByQuery.get(plural));
      assert.deepEqual((await lookup(plural, "vegan")).direct, []);
      if (singular === "cucumber") {
        assert.ok(first.directPage?.nextCursor);
        assert.ok(alternate.directPage?.nextCursor);
        const p2 = await search(pageParams(plural, alternate.directPage.nextCursor));
        assert.deepEqual(p2.direct, (await search(pageParams(singular, first.directPage.nextCursor))).direct);
        assert.equal(p2.directPage?.nextCursor, null);
        assert.equal(new Set([...alternate.direct, ...p2.direct].map(r => r.id)).size, 27);
      }
      const exact = "fixture-garden-spelling-exact-" + singular.replaceAll(" ", "-");
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [exact, plural]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,'Distinct exact swap')", [exact + "-swap", exact]);
      assert.deepEqual((await lookup(plural)).direct.map(r => r.id), [exact + "-swap"]);
      assert.deepEqual((await lookup(plural, "vegetarian")).direct, []);
      assert.deepEqual((await lookup(singular, "vegetarian")).direct.map(r => r.id), rowsByQuery.get(plural));
    }
    for (const q of ["pickled beets", "turnip greens", "beet greens", "daikon powder", "canned water chestnuts", "water chestnut flour", "english cucumber", "pickled cucumbers"]) {
      assert.deepEqual((await lookup(q)).direct, []);
    }
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-garden-spelling-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-garden-spelling-%';
    `);
  }

  {
    const pantryQueries = [
      ["extra-virgin olive oil", "extra virgin olive oil"],
      ["red-wine vinegar", "red wine vinegar"],
      ["white-wine vinegar", "white wine vinegar"],
      ["apple-cider vinegar", "apple cider vinegar"],
      ["rice-wine vinegar", "rice wine vinegar"],
      ["garbanzo beans", "garbanzo bean"],
      ["chili flakes", "chili flake"],
      ["red pepper flakes", "red pepper flake"],
      ["canned tomatoes", "canned tomato"],
      ["crushed tomatoes", "crushed tomato"],
      ["pears", "pear"],
      ["dried pears", "dried pear"],
      ["dried figs", "dried fig"],
      ["prunes", "prune"],
      ["raspberries", "raspberry"],
    ];
    for (const [index, [query, owner]] of pantryQueries.entries()) {
      const id = `fixture-pantry-names-${index}`;
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [id, owner]);
      await client.query(`INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES ($1,$2,'Pantry fixture','["vegetarian"]')`, [id + "-swap", id]);
      assert.deepEqual((await lookup(query)).direct.map(row => row.id), [id + "-swap"]);
      assert.deepEqual((await lookup(query, "vegetarian")).direct.map(row => row.id), [id + "-swap"]);
      assert.deepEqual((await lookup(query, "vegan")).direct, []);
      const exact = id + "-exact";
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [exact, query]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,'Distinct exact swap')", [exact + "-swap", exact]);
      assert.deepEqual((await lookup(query)).direct.map(row => row.id), [exact + "-swap"]);
      assert.deepEqual((await lookup(query, "vegetarian")).direct, []);
      assert.deepEqual((await lookup(owner, "vegetarian")).direct.map(row => row.id), [id + "-swap"]);
    }
    for (const query of ["aged red-wine vinegar", "seasoned rice-wine vinegar", "roasted garbanzo beans",
      "Korean chili flakes", "smoked red pepper flakes", "diced canned tomatoes", "fire-roasted crushed tomatoes", "dried asian pears", "fresh pears", "asian pears", "canned pears", "fresh figs", "pitted prunes", "black raspberries", "frozen raspberries"]) {
      assert.deepEqual((await lookup(query)).direct, []);
    }
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-pantry-names-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-pantry-names-%';
    `);
  }

  {
    for (const singular of ["mape", "chestnut", "water chestnut"]) {
      const owner = "fixture-mape-name-" + singular.replaceAll(" ", "-");
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner, singular]);
      await client.query(`INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES ($1,$2,'Fixture swap name','["vegetarian"]')`,
        [owner + "-swap", owner]);
    }
    for (const [q, singular] of [["tahitian chestnut", "mape"], ["polynesian chestnut", "mape"], ["fiji chestnut", "mape"], ["chestnuts", "chestnut"]] as const) {
      const owner = "fixture-mape-name-" + singular;
      assert.deepEqual((await lookup(q)).direct.map(r => r.id), [owner + "-swap"]);
      assert.deepEqual((await lookup(q, "vegetarian")).direct.map(r => r.id), [owner + "-swap"]);
      assert.deepEqual((await lookup(q, "vegan")).direct, []);
      const exact = "fixture-mape-name-exact-" + q.replaceAll(" ", "-");
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [exact, q]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,'Distinct exact swap')", [exact + "-swap", exact]);
      assert.deepEqual((await lookup(q)).direct.map(r => r.id), [exact + "-swap"]);
      assert.deepEqual((await lookup(q, "vegetarian")).direct, []);
      assert.deepEqual((await lookup(singular, "vegetarian")).direct.map(r => r.id), [owner + "-swap"]);
    }
    assert.deepEqual((await lookup("water chestnuts")).direct.map(r => r.id), ["fixture-mape-name-water-chestnut-swap"]);
    for (const q of ["shelled mape", "italian chestnuts", "roasted chestnuts", "tahitian chestnut flour", "masticha"]) {
      assert.deepEqual((await lookup(q)).direct, []);
    }
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-mape-name-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-mape-name-%';
    `);
  }

  {
    for (const singular of ["collard green", "breadcrumb", "bread crumb", "dry breadcrumb", "plain breadcrumb", "panko"]) {
      const owner = "fixture-collards-crumb-" + singular.replaceAll(" ", "-");
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner, singular]);
      await client.query(`INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES ($1,$2,'Fixture swap name','["vegetarian"]')`,
        [owner + "-swap", owner]);
    }
    for (const [q, singular] of [["collards", "collard green"], ["breadcrumbs", "breadcrumb"], ["bread crumbs", "bread crumb"], ["dry breadcrumbs", "dry breadcrumb"], ["plain breadcrumbs", "plain breadcrumb"]] as const) {
      const owner = "fixture-collards-crumb-" + singular.replaceAll(" ", "-");
      assert.deepEqual((await lookup(q)).direct.map(r => r.id), [owner + "-swap"]);
      assert.deepEqual((await lookup(q, "vegetarian")).direct.map(r => r.id), [owner + "-swap"]);
      assert.deepEqual((await lookup(q, "vegan")).direct, []);
      const exact = "fixture-collards-crumb-exact-" + q.replaceAll(" ", "-");
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [exact, q]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,'Distinct exact swap')", [exact + "-swap", exact]);
      assert.deepEqual((await lookup(q)).direct.map(r => r.id), [exact + "-swap"]);
      assert.deepEqual((await lookup(q, "vegetarian")).direct, []);
      assert.deepEqual((await lookup(singular, "vegetarian")).direct.map(r => r.id), [owner + "-swap"]);
    }
    assert.deepEqual((await lookup("panko")).direct.map(r => r.id), ["fixture-collards-crumb-panko-swap"]);
    for (const q of ["fresh collards", "plain dry bread crumbs", "seasoned breadcrumbs", "panko breadcrumbs", "fresh breadcrumbs", "dried breadcrumbs", "dried apricots"]) {
      assert.deepEqual((await lookup(q)).direct, []);
    }
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-collards-crumb-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-collards-crumb-%';
    `);
  }

  {
    await client.query(`
      INSERT INTO substitution_ingredients(id,ingredient) VALUES
        ('fixture-mahon-owner','mahon'), ('fixture-mahon-beaufort','beaufort'),
        ('fixture-mahon-beaufort-cheese','beaufort cheese'), ('fixture-mahon-chevre','bleu de chevre'),
        ('fixture-mahon-accent-chevre','bleu de chèvre');
      INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES
        ('fixture-mahon-swap','fixture-mahon-owner','Fixture canonical swap','["vegetarian"]'),
        ('fixture-mahon-b','fixture-mahon-beaufort','Fixture Beaufort swap','[]'),
        ('fixture-mahon-bc','fixture-mahon-beaufort-cheese','Fixture Beaufort cheese swap','[]'),
        ('fixture-mahon-ch','fixture-mahon-chevre','Fixture unaccented owner swap','[]'),
        ('fixture-mahon-ach','fixture-mahon-accent-chevre','Fixture accented owner swap','[]');
    `);
    for (const [i, q] of ["mahón", "mahon cheese", "mahón cheese"].entries()) {
      assert.deepEqual((await lookup(q)).direct.map(r => r.id), ["fixture-mahon-swap"]);
      assert.deepEqual((await lookup(q, "vegetarian")).direct.map(r => r.id), ["fixture-mahon-swap"]);
      assert.deepEqual((await lookup(q, "vegan")).direct, []);
      const exactId = "fixture-mahon-exact-" + i;
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [exactId, q]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,'Distinct exact swap')", [exactId + "-swap", exactId]);
      assert.deepEqual((await lookup(q)).direct.map(r => r.id), [exactId + "-swap"]);
      assert.deepEqual((await lookup(q, "vegetarian")).direct, []);
      assert.deepEqual((await lookup("mahon", "vegetarian")).direct.map(r => r.id), ["fixture-mahon-swap"]);
    }
    for (const [q, id] of [["beaufort", "b"], ["beaufort cheese", "bc"], ["bleu de chevre", "ch"], ["bleu de chèvre", "ach"]]) {
      assert.deepEqual((await lookup(q)).direct.map(r => r.id), ["fixture-mahon-" + id]);
    }
    for (const q of ["mahón-menorca", "mahon menorca", "mahón artesano", "aged mahón", "mature mahón cheese"]) {
      assert.deepEqual((await lookup(q)).direct, []);
    }
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-mahon-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-mahon-%';
    `);
  }


  {
    for (const [index, [q, canonical]] of [["almonds", "almond"], ["capulin cherries", "capulin cherry"], ["huauzontles", "huauzontle"], ["pink peppercorns", "pink peppercorn"]].entries()) {
      const owner = "fixture-four-exact-plurals-" + index;
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [owner, canonical]);
      await client.query(`INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES ($1,$2,'Canonical fixture swap','["vegetarian"]')`, [owner + "-swap", owner]);
      assert.deepEqual((await lookup(q)).direct.map(r => r.id), [owner + "-swap"], q);
      assert.deepEqual((await lookup(q, "vegetarian")).direct.map(r => r.id), [owner + "-swap"], q);
      assert.deepEqual((await lookup(q, "vegan")).direct, [], q);
      const exact = owner + "-exact";
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [exact, q]);
      assert.deepEqual((await lookup(q)).direct, [], "an empty exact owner must have precedence");
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,'Distinct exact swap')", [exact + "-swap", exact]);
      assert.deepEqual((await lookup(q)).direct.map(r => r.id), [exact + "-swap"], q);
      assert.deepEqual((await lookup(q, "vegetarian")).direct, [], q);
      assert.deepEqual((await lookup(canonical, "vegetarian")).direct.map(r => r.id), [owner + "-swap"], q);
    }
    for (const q of ["capulín cherries", "acerola", "jamaican cherry", "shelled almonds", "blanched almonds", "almond flour", "budding quinoa greens", "ground pink peppercorns", "green peppercorns", "mixed peppercorns"]) {
      assert.deepEqual((await lookup(q)).direct, [], q);
    }
    await client.query(`
      DELETE FROM substitutions WHERE id LIKE 'fixture-four-exact-plurals-%';
      DELETE FROM substitution_ingredients WHERE id LIKE 'fixture-four-exact-plurals-%';
    `);
  }

  {
    const owner = "fixture-literal-bilberry";
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,'bilberry')", [owner]);
    await client.query("INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES ($1,$2,'Bilberry fixture swap',$3::jsonb)", [owner + "-swap", owner, JSON.stringify(["vegetarian"])]);
    const ids = async (q: string, diet?: string) => (await lookup(q, diet)).direct.map(r => r.id);
    assert.deepEqual(await ids("bilberries"), [owner + "-swap"]);
    assert.deepEqual(await ids("bilberries", "vegetarian"), [owner + "-swap"]);
    assert.deepEqual(await ids("bilberries", "vegan"), []);
    for (const q of ["wild bilberry", "dried bilberry", "frozen bilberries", "whortleberry", "huckleberry", "blueberry"]) {
      assert.ok(!(await ids(q)).includes(owner + "-swap"), q);
    }
    const exact = owner + "-exact";
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,'bilberries')", [exact]);
    assert.deepEqual(await ids("bilberries"), []);
    await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,'Different exact swap')", [exact + "-swap", exact]);
    assert.deepEqual(await ids("bilberries"), [exact + "-swap"]);
    assert.deepEqual(await ids("bilberries", "vegetarian"), []);
    assert.deepEqual(await ids("bilberry", "vegetarian"), [owner + "-swap"]);
    await client.query("DELETE FROM substitutions WHERE ingredient_id IN ($1,$2)", [owner, exact]);
    await client.query("DELETE FROM substitution_ingredients WHERE id IN ($1,$2)", [owner, exact]);
  }

  const reviewedFoodLabels = [
    ["beurre manie", "beurre manié"],
    ["jagermeister", "jägermeister"],
    ["pate", "pâté"],
    ["rondele", "rondelé"],
    ["double acting baking powder", "baking powder double acting"],
    ["sweet onions", "sweet onion"],
    ["dried currants", "dried currant"],
    ["rice crackers", "rice cracker"],
    ["potato chips", "potato chip"],
    ["sesame seeds", "sesame seed"],
    ["longans", "longan"],
    ["rambutans", "rambutan"],
    ["kiwi berries", "baby kiwifruit"],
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
    ["bearnaise sauce", "béarnaise sauce"],
    ["bechamel", "béchamel"],
    ["acai", "açai"],
    ["benedictine", "bénédictine"],
    ["paneer", "panir"],
    ["pont-l'évêque", "pont l evêque"],
    ["fourme d'ambert", "fourme d ambert"],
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
    if (alias === "acai") {
      assert.deepEqual((await lookup("açaí")).direct, normalized.direct);
      assert.deepEqual((await lookup("açaí", "vegan")).direct.map(r => r.id), [key + "-tagged"]);
      await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES($1, 'açaí')", [key + "-accent-exact"]);
      await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES($1, $2, 'Exact accented fixture')",
        [key + "-accent-exact-row", key + "-accent-exact"]);
      assert.deepEqual((await lookup("açaí")).direct.map(r => r.id), [key + "-accent-exact-row"]);
      assert.deepEqual((await lookup("açaí", "vegan")).direct, []);
    }
    if (alias === "kiwi berries") {
      for (const spelling of ["kiwiberries", "kiwiberry", "kiwi berry"]) {
        assert.deepEqual((await lookup(spelling)).direct, normalized.direct, spelling);
        assert.deepEqual((await lookup(spelling, "vegan")).direct.map((r) => r.id), [key + "-tagged"], spelling);
      }
      for (const separate of ["kiwi", "gold kiwi", "fuzzy kiwifruit", "dried kiwi berries", "arctic kiwiberry"]) {
        assert.equal((await lookup(separate)).ingredient, null, separate);
      }
    }
    await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES($1, $2)", [key + "-exact", alias]);
    await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES($1, $2, $3)",
      [key + "-exact-result", key + "-exact", "Exact ingredient swap"]);
    assert.deepEqual((await lookup(alias)).direct.map((r) => r.id), [key + "-exact-result"], alias);
    assert.deepEqual((await lookup(alias, "vegan")).direct, [], "diet filters do not fall through an exact label");
  }


  for (const separate of ["compound butter", "jägermeister cold brew", "mushroom pate", "rondele garlic and herbs"]) {
    assert.equal((await lookup(separate)).ingredient, null, separate);
  }

  await client.query("BEGIN");
  try {
    const bareMushroomAliases = [["porcini mushroom", "porcini"], ["morel mushroom", "morel"]];
    const mushroomIds = [];
    for (const [i, [query, canonical]] of bareMushroomAliases.entries()) {
      const id = "fixture-bare-mushroom-" + i;
      mushroomIds.push(id + "-tagged", id + "-ordinary");
      await client.query("INSERT INTO substitution_ingredients (id, ingredient) VALUES ($1,$2)", [id, canonical]);
      await client.query(`INSERT INTO substitutions (id,ingredient_id,text,ratio,diet_tags) VALUES
        ($1,$3,'Fixture commercial mushroom A','fixture only','["vegan"]'),
        ($2,$3,'Fixture commercial mushroom B',NULL,'[]')`, [id + "-tagged", id + "-ordinary", id]);
      const baseline = await lookup(canonical);
      assert.equal(baseline.ingredient, canonical);
      assert.equal(baseline.direct.length, 2);
      assert.deepEqual((await lookup(query)).direct, baseline.direct, query);
      assert.deepEqual((await lookup(query, "vegan")).direct, (await lookup(canonical, "vegan")).direct, query);
      await client.query("INSERT INTO substitution_ingredients (id,ingredient) VALUES ($1,$2)", [id+"-exact",query]);
      await client.query("INSERT INTO substitutions (id,ingredient_id,text) VALUES ($1,$2,'Separate exact label fixture')", [id+"-exact-row",id+"-exact"]);
      assert.deepEqual((await lookup(query)).direct.map(r=>r.id),[id+"-exact-row"],query);
      assert.deepEqual((await lookup(query,"vegan")).direct,[],query);
    }
    for (const q of ["dried porcini", "dried porcini mushroom", "dried morel", "dried morel mushroom", "king oyster mushroom", "lion’s mane mushroom", "lion's mane mushroom", "fresh porcini", "fresh morel"]) {
      assert(!(await lookup(q)).direct.some(x=>mushroomIds.includes(x.id)),q);
    }
    await client.query("INSERT INTO substitution_ingredients (id,ingredient) VALUES ('fixture-dried-porcini','dried porcini mushroom')");
    await client.query("INSERT INTO substitutions (id,ingredient_id,text) VALUES ('fixture-dried-row','fixture-dried-porcini','Separate dried exact fixture')");
    assert.deepEqual((await lookup("dried porcini mushroom")).direct.map(x=>x.id),["fixture-dried-row"]);
    assert(!(await lookup("dried porcini")).direct.some(x=>x.id==="fixture-dried-row"));
  } finally {
    await client.query("ROLLBACK");
  }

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
  await client.query(`
    INSERT INTO substitution_ingredients (id, ingredient) VALUES
      ('dutch-cocoa', 'dutch process cocoa'), ('natural-cocoa', 'natural cocoa powder'),
      ('plain-cocoa', 'cocoa powder');
    INSERT INTO substitutions (id, ingredient_id, text, components) VALUES
      ('dutch-cocoa-direct', 'dutch-cocoa', 'Synthetic Dutch-process option', '[{"item":"synthetic Dutch-process option"}]'),
      ('natural-cocoa-direct', 'natural-cocoa', 'Synthetic natural option', '[{"item":"synthetic natural option"}]'),
      ('plain-cocoa-direct', 'plain-cocoa', 'Synthetic general cocoa option', '[{"item":"synthetic general option"}]'),
      ('cocoa-reverse', 'plain-cocoa', 'Dutch-process cocoa powder', '[{"item":"Dutch-process cocoa powder"}]');
  `);
  const dutch = await lookup("dutch process cocoa");
  assert.deepEqual(dutch.direct.map(row => row.id), ["dutch-cocoa-direct"]);
  for (const alias of ["Dutch-process cocoa", "Dutch-process cocoa powder", "Dutch process cocoa powder", "DUTCH‑PROCESS  COCOA POWDER"]) {
    assert.deepEqual((await lookup(alias)).direct, dutch.direct, alias);
    assert.deepEqual((await lookup(alias, "vegan")).direct, [], "alias does not assign diet tags");
  }
  assert.ok((await lookup("Dutch-process cocoa powder")).related.some(row => row.id === "cocoa-reverse"));
  assert.deepEqual((await lookup("natural cocoa powder")).direct.map(row => row.id), ["natural-cocoa-direct"]);
  assert.deepEqual((await lookup("cocoa powder")).direct.map(row => row.id), ["cocoa-reverse", "plain-cocoa-direct"]);
  assert.equal((await lookup("Black Dutch-process cocoa powder")).ingredient, null);
  await client.query(`
    INSERT INTO substitution_ingredients (id, ingredient) VALUES ('dutch-cocoa-exact', 'dutch-process cocoa powder');
    INSERT INTO substitutions (id, ingredient_id, text) VALUES
      ('dutch-cocoa-exact-direct', 'dutch-cocoa-exact', 'Synthetic future exact entry');
  `);
  assert.deepEqual((await lookup("Dutch-process cocoa powder")).direct.map(row => row.id), ["dutch-cocoa-exact-direct"]);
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

  const reviewedSpellingCases = [
    ["dragées", "dragee"], ["cornflake crumbs", "cornflake crumb"], ["fennel seeds", "fennel seed"],
    ["lima beans", "lima bean"], ["lingonberries", "lingonberry"],
  ] as const;
  for (const [i, [, canonical]] of reviewedSpellingCases.entries()) {
    await client.query("INSERT INTO substitution_ingredients (id, ingredient) VALUES ($1, $2)", [`aliases-1731-owner-${i}`, canonical]);
    await client.query("INSERT INTO substitutions(id, ingredient_id, text, diet_tags) VALUES ($1, $2, $3, $4::jsonb)",
      [`aliases-1731-swap-${i}`, `aliases-1731-owner-${i}`, `Fixture swap ${i}`, '["vegan"]']);
  }
  for (const [i, [input, canonical]] of reviewedSpellingCases.entries()) {
    const alias = await lookup(input);
    const exact = await lookup(canonical);
    assert.ok(exact.direct.some(row => row.id === `aliases-1731-swap-${i}`), input);
    assert.equal(alias.ingredient, exact.ingredient, input);
    assert.deepEqual(alias.direct, exact.direct, input);
    assert.deepEqual((await lookup(input, "vegan")).direct, (await lookup(canonical, "vegan")).direct, input);
    assert.deepEqual((await lookup(input, "vegetarian")).direct, [], input);
  }
  for (const input of ["ground fennel seeds", "dried lima beans", "frozen lingonberries", "lingonberry preserves"]) {
    assert.deepEqual((await lookup(input)).direct, [], input);
  }
  await client.query("INSERT INTO substitution_ingredients (id, ingredient) VALUES ('aliases-1731-exact', 'lima beans')");
  await client.query("INSERT INTO substitutions (id, ingredient_id, text, diet_tags) VALUES ($1, $2, $3, $4::jsonb)", ['aliases-1731-exact-swap', 'aliases-1731-exact', 'Exact fixture swap', '["vegetarian"]']);
  assert.deepEqual((await lookup("lima beans")).direct.map(row => row.id), ["aliases-1731-exact-swap"]);
  assert.deepEqual((await lookup("lima beans", "vegan")).direct, [], "filtering an exact owner does not enable the alias");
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
  await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES ('exact-eggs', 'Eggs')");
  await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES ('eggs-direct', 'exact-eggs', 'Exact source swap')");
  assert.deepEqual((await lookup("eggs")).direct.map((row) => row.id), ["eggs-direct"], "exact catalog names take precedence over the alias");
  await client.query(`
    INSERT INTO substitution_ingredients (id, ingredient) VALUES
      ('scallop-seafood', 'scallop'), ('shark-source', 'shark'),
      ('arame-seaweed', 'arame'), ('dulse-seaweed', 'dulse'), ('hijiki-source', 'hijiki');
    INSERT INTO substitutions (id, ingredient_id, text, ratio) VALUES
      ('61263859-0bc4-4d15-aa27-368a62a31e85', 'scallop-seafood', 'shark (general)', ''),
      ('10630549-5215-44fe-9ed2-d690ca2cb757', 'arame-seaweed', 'hijiki', ''),
      ('a40af2f6-931e-41a8-88b4-c633cb0847b7', 'dulse-seaweed', 'hijiki (general)', ''),
      ('scallop-existing', 'scallop-seafood', 'sea scallop', '1:1'),
      ('shark-existing', 'shark-source', 'another fish', '1:1'),
      ('arame-existing', 'arame-seaweed', 'wakame', '1:1'),
      ('dulse-existing', 'dulse-seaweed', 'nori', '1:1'),
      ('hijiki-existing', 'hijiki-source', 'wakame', '1:1');
  `);
  const scallops = await lookup("scallops");
  assert.equal(scallops.ingredient, "scallop");
  assert.deepEqual(scallops.direct, (await lookup("scallop")).direct);
  assert.deepEqual(scallops.direct.map((row) => row.id), ["scallop-existing"]);
  assert.deepEqual((await lookup("arame")).direct.map((row) => row.id), ["arame-existing"]);
  assert.deepEqual((await lookup("dulse")).direct.map((row) => row.id), ["dulse-existing"]);
  for (const [ingredient, expected] of [
    ["scallop", "scallop-existing"], ["arame", "arame-existing"], ["dulse", "dulse-existing"],
  ]) {
    for (const filters of [{ q: ingredient }, { q: ingredient, ingredient }, { ingredient }]) {
      const params = new URLSearchParams({ limit: "100" });
      for (const [key, value] of Object.entries(filters)) if (value !== undefined) params.set(key, value);
      const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/legacy-substitutions` + "?" + params);
      assert.equal(response.status, 200);
      const legacy = await response.json() as { total: number; items: Row[] };
      assert.equal(legacy.total, 1, ingredient + " legacy total must exclude the hidden recommendation");
      assert.deepEqual(legacy.items.map((row) => row.id), [expected], ingredient + " legacy search");
    }
  }

  await client.query("INSERT INTO substitutions (id, ingredient_id, text) VALUES ('arame-reverse-control', 'dulse-seaweed', 'arame')");
  const legacyUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/legacy-substitutions`;
  const broadLegacy = await (await fetch(legacyUrl + "?q=arame")).json() as { total: number; items: Row[] };
  assert.equal(broadLegacy.total, 2, "unfiltered search keeps a non-held reverse match");
  assert.deepEqual(broadLegacy.items.map((row) => row.id).sort(), ["arame-existing", "arame-reverse-control"]);
  const narrowLegacy = await (await fetch(legacyUrl + "?q=arame&ingredient=arame")).json() as { total: number; items: Row[] };
  assert.equal(narrowLegacy.total, 1, "ingredient filter groups with both search alternatives");
  assert.deepEqual(narrowLegacy.items.map((row) => row.id), ["arame-existing"]);
  await client.query("DELETE FROM substitutions WHERE id='arame-reverse-control'");

  const observed = {"id":"1d8f94ce-c1b2-4d64-b657-3e724ea6fbd7","ingredient_id":"2a591a55-954e-471f-b1ad-9dde76672bbe","text":"ground turkey (general)","signature":"dried porcini mushroom => ground turkey | context:general","provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c2374ab2","ingredient_processed_id":"d270ee92","substitution_original_id":"26378ad4","substitution_processed_id":"63df5a71"}]};
  await client.query(
    "INSERT INTO substitution_ingredients (id,ingredient) VALUES ($1,'dried porcini mushroom'),('cook-porcini','porcini'),('cook-turkey','ground turkey')",
    [observed.ingredient_id]);
  await client.query(`INSERT INTO substitutions (id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES
    ($1,$2,$3,$4,'general','','[{"item":"ground turkey"}]',$5::jsonb),
    ('cook-porcini-reviewed','cook-porcini','Ordinary mushroom fixture','','','', '[]','[]'),
    ('cook-turkey-reviewed','cook-turkey','Ground chicken fixture','','','', '[]','[]'),
    ('cook-dried-reviewed',$2,'Reviewed dried formulation fixture','','','', '[]','[]')`,
    [observed.id, observed.ingredient_id, observed.text, observed.signature, JSON.stringify(observed.provenance)]);
  const readObserved = async () => (await client.query("SELECT * FROM substitutions WHERE id=$1", [observed.id])).rows;
  const frozenDriedPair = await readObserved();
  const driedQuery = await lookup("dried porcini mushroom");
  assert.equal(driedQuery.ingredient, "dried porcini mushroom");
  assert.deepEqual(driedQuery.direct.map(x => x.id), ["cook-dried-reviewed"]);
  assert.deepEqual((await lookup("porcini")).direct.map(x => x.id),["cook-porcini-reviewed"]);
  const turkeyLookup = await lookup("ground turkey");
  assert.deepEqual(turkeyLookup.direct.map(x => x.id),["cook-turkey-reviewed"]);
  assert.ok(!turkeyLookup.related.some(x => x.id === observed.id));
  for (const [q,ingredient] of [["dried porcini mushroom",""],["dried porcini mushroom","dried porcini mushroom"],["ground turkey",""]]) {
    const legacy = await fetch(legacyUrl + "?" + new URLSearchParams({q, ...(ingredient ? {ingredient} : {})}));
    assert.equal(legacy.status,200);
    const result = await legacy.json() as {total:number; items:Row[]};
    assert.ok(result.items.length && !result.items.some(x=>x.id===observed.id));
    assert.equal(result.total,result.items.length);
  }
  assert.deepEqual(await readObserved(),frozenDriedPair);
  for (const [mutate, alteredValue, originalValue] of [
    ["UPDATE substitutions SET method=$2::jsonb WHERE id=$1", JSON.stringify({action:"fixture editorial change"}), "{}"],
    ["UPDATE substitutions SET ratio=$2 WHERE id=$1", null, ""],
    ["UPDATE substitutions SET provenance=$2::jsonb WHERE id=$1", "[]", JSON.stringify(observed.provenance)],
  ] as const) {
    await client.query(mutate,[observed.id,alteredValue]);
    assert.ok((await lookup("dried porcini mushroom")).direct.some(x=>x.id===observed.id));
    await client.query(mutate,[observed.id,originalValue]);
  }
  assert.ok(!(await lookup("dried porcini mushroom")).direct.some(x=>x.id===observed.id));
  assert.deepEqual(await readObserved(),frozenDriedPair);

  // The two directions of the imported ClearJel pair conflate different products.
  {
    const imports = [{"id":"1405ad25-151a-4ae7-8cff-056d0116c864","ingredientId":"503ad447-0fd9-4e95-92f0-f2cb6ddcbc48","text":"instant clearjel (general)","signature":"clearjel => instant clearjel | context:general","context":"general","components":[{"item":"instant clearjel"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c0aec959","ingredient_processed_id":"176ab25d","substitution_original_id":"718a9c45","substitution_processed_id":"a8bbc434"}],"owner":"clearjel"},{"id":"a0fd0841-f50c-4013-bf39-67789ff23dd0","ingredientId":"fc787d2a-3d35-4359-a026-3d54bb6c77bb","text":"clearjel (general)","signature":"instant clearjel => clearjel | context:general","context":"general","components":[{"item":"clearjel"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"718a9c45","ingredient_processed_id":"a8bbc434","substitution_original_id":"c0aec959","substitution_processed_id":"176ab25d"}],"owner":"instant clearjel"}];
    for (const row of imports) {
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [row.ingredientId,row.owner]);
      await client.query(`INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance)
        VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb),($8,$2,'Different baking fixture',$8,'baking','','[]','[]')`,
        [row.id,row.ingredientId,row.text,row.signature,row.context,JSON.stringify(row.components),JSON.stringify(row.provenance),row.id+"-control"]);
    }
    const snapshot = async () => (await client.query("SELECT * FROM substitutions WHERE id IN ($1,$2) ORDER BY id", imports.map(row=>row.id))).rows;
    const before = await snapshot();
    for (const row of imports) {
      assert.deepEqual((await lookup(row.owner)).direct.map(x=>x.id),[row.id+"-control"]);
      assert.deepEqual((await search(pageParams(row.owner))).direct.map(x=>x.id),[row.id+"-control"]);
      assert.ok(!(await lookup(row.components[0].item)).related.some(x=>x.id===row.id));
      const legacy = await fetch(legacyUrl + "?" + new URLSearchParams({ingredient:row.owner}));
      assert.equal(legacy.status,200);
      assert.deepEqual((await legacy.json() as {items:Row[]}).items.map(x=>x.id),[row.id+"-control"]);
    }
    assert.deepEqual(await snapshot(), before);
    for (const row of imports) {
      await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[row.id,JSON.stringify({action:"Different, reviewed fixture"})]);
      assert.ok((await lookup(row.owner)).direct.some(x=>x.id===row.id));
      await client.query("DELETE FROM substitutions WHERE ingredient_id=$1",[row.ingredientId]);
      await client.query("DELETE FROM substitution_ingredients WHERE id=$1",[row.ingredientId]);
    }
  }

  {
    const onion = {"id":"29a78281-92a6-469c-a0a7-51bf455c5e78","ingredientId":"b8b3db06-b7d5-415a-81dc-90a29055a50d","text":"onion flake (general)","context":"general","components":[{"item":"onion flake"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"75267cd5","ingredient_processed_id":"a537e0ed","substitution_original_id":"e88bced1","substitution_processed_id":"7e131183"}],"signature":"menudo mix => onion flake | context:general"};
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,'menudo mix'),('fixture-blend-onion','onion flake')",[onion.ingredientId]);
    await client.query(`INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance)
      VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb),('fixture-blend-sibling',$2,'Whole blend fixture','fixture-blend-sibling','general','','[]','[]')`,
      [onion.id,onion.ingredientId,onion.text,onion.signature,onion.context,JSON.stringify(onion.components),JSON.stringify(onion.provenance)]);
    assert.deepEqual((await lookup("menudo mix")).direct.map(row=>row.id),["fixture-blend-sibling"]);
    assert.deepEqual((await search(pageParams("menudo mix"))).direct.map(row=>row.id),["fixture-blend-sibling"]);
    assert.ok(!(await lookup("onion flake")).related.some(row=>row.id===onion.id));
    const legacyBlend = await fetch(legacyUrl + "?" + new URLSearchParams({ingredient:"menudo mix"}));
    assert.equal(legacyBlend.status,200);
    assert.deepEqual((await legacyBlend.json() as {items:Row[]}).items.map(row=>row.id),["fixture-blend-sibling"]);
    await client.query("UPDATE substitutions SET provenance='[]' WHERE id=$1",[onion.id]);
    assert.ok((await lookup("menudo mix")).direct.some(row=>row.id===onion.id));
    await client.query("DELETE FROM substitutions WHERE ingredient_id=$1",[onion.ingredientId]);
    await client.query("DELETE FROM substitution_ingredients WHERE id IN ($1,'fixture-blend-onion')",[onion.ingredientId]);
  }
  {
    const creminiLiquid = {"id":"34c25fce-5734-4b1e-861d-482f004521ea","ingredientId":"b33a3545-76a8-4f03-8a37-e339c337bb76","text":"liquid (general)","signature":"cremini mushroom => liquid | context:general","context":"general","components":[{"item":"liquid"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"40263544","ingredient_processed_id":"88f0d304","substitution_original_id":"755fbfd1","substitution_processed_id":"dde25e8b"}]};
    await client.query(
      "INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,'cremini mushroom'),('fixture-cremini-pairing-control','other cremini fixture'),('fixture-liquid-ingredient','liquid')",
      [creminiLiquid.ingredientId]);
    await client.query(
      "INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,'general','',$5::jsonb,$6::jsonb)",
      [creminiLiquid.id,creminiLiquid.ingredientId,creminiLiquid.text,creminiLiquid.signature,JSON.stringify(creminiLiquid.components),JSON.stringify(creminiLiquid.provenance)]);
    await client.query(`
      INSERT INTO substitutions(id,ingredient_id,text) VALUES
        ('cremini-control-one',$1,'shiitake mushroom'), ('cremini-control-two',$1,'white mushroom'),
        ('liquid-different-owner','fixture-cremini-pairing-control','liquid (general)'),
        ('liquid-direct-control','fixture-liquid-ingredient','synthetic liquid option');
    `,[creminiLiquid.ingredientId]);
    const [originalCreminiLiquid] = (await client.query("SELECT * FROM substitutions WHERE id=$1",[creminiLiquid.id])).rows;
    const directCreminis = (data: Results) => data.direct.map(row => row.id).sort();
    assert.deepEqual(directCreminis(await lookup("cremini mushroom")),["cremini-control-one","cremini-control-two"]);
    assert.deepEqual(directCreminis(await search(pageParams("cremini mushroom"))),["cremini-control-one","cremini-control-two"]);
    const oldCreminiResponse = await fetch(legacyUrl + "?" + new URLSearchParams({ingredient:"cremini mushroom"}));
    assert.equal(oldCreminiResponse.status,200);
    const oldCremini = await oldCreminiResponse.json() as {items:Row[]};
    assert.deepEqual(oldCremini.items.map(row=>row.id).sort(),["cremini-control-one","cremini-control-two"]);
    assert.deepEqual(directCreminis(await lookup("liquid")),["liquid-direct-control"]);
    assert.ok((await lookup("liquid")).related.some(row=>row.id==="liquid-different-owner"));
    assert.ok(!(await lookup("liquid")).related.some(row=>row.id===creminiLiquid.id));
    assert.deepEqual((await client.query("SELECT * FROM substitutions WHERE id=$1",[creminiLiquid.id])).rows,[originalCreminiLiquid]);
    await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[creminiLiquid.id,JSON.stringify({action:"Different authored fixture"})]);
    assert.ok((await lookup("cremini mushroom")).direct.some(row=>row.id===creminiLiquid.id),"a later independently authored row is not silently hidden");
    const fixtureOwners = [creminiLiquid.ingredientId, "fixture-cremini-pairing-control", "fixture-liquid-ingredient"];
    await client.query("DELETE FROM substitutions WHERE ingredient_id IN ($1,$2,$3)", fixtureOwners);
    await client.query("DELETE FROM substitution_ingredients WHERE id IN ($1,$2,$3)", fixtureOwners);
  }
  {
    const noodleCookie = {"id":"7d268b6d-e863-4ce3-93b8-85483ac73274","ingredientId":"cc7206fd-b761-4370-a9d9-7d00939455a4","text":"cookie (general)","signature":"chow mein noodle => cookie | context:general","context":"general","components":[{"item":"cookie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"1d486d14","ingredient_processed_id":"3d0f048f","substitution_original_id":"bb19691e","substitution_processed_id":"ba97095a"}]};
    await client.query(
      "INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,'chow mein noodle'),('fixture-noodle-pairing-control','other noodle fixture'),('fixture-standalone-cookie','cookie')",
      [noodleCookie.ingredientId]);
    await client.query(
      "INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,'general','',$5::jsonb,$6::jsonb)",
      [noodleCookie.id,noodleCookie.ingredientId,noodleCookie.text,noodleCookie.signature,JSON.stringify(noodleCookie.components),JSON.stringify(noodleCookie.provenance)]);
    await client.query(`
      INSERT INTO substitutions(id,ingredient_id,text) VALUES
        ('noodle-cookie-control-one',$1,'chinese wheat noodle'), ('noodle-cookie-control-two',$1,'egg noodle'),
        ('cookie-different-noodle-owner','fixture-noodle-pairing-control','cookie (general)'),
        ('cookie-standalone-control','fixture-standalone-cookie','synthetic cookie option');
    `,[noodleCookie.ingredientId]);
    const [originalNoodleCookie] = (await client.query("SELECT * FROM substitutions WHERE id=$1",[noodleCookie.id])).rows;
    const directNoodles = (data: Results) => data.direct.map(row => row.id).sort();
    assert.deepEqual(directNoodles(await lookup("chow mein noodle")),["noodle-cookie-control-one","noodle-cookie-control-two"]);
    assert.deepEqual(directNoodles(await search(pageParams("chow mein noodle"))),["noodle-cookie-control-one","noodle-cookie-control-two"]);
    const oldNoodleResponse = await fetch(legacyUrl + "?" + new URLSearchParams({ingredient:"chow mein noodle"}));
    assert.equal(oldNoodleResponse.status,200);
    const oldNoodle = await oldNoodleResponse.json() as {items:Row[]};
    assert.deepEqual(oldNoodle.items.map(row=>row.id).sort(),["noodle-cookie-control-one","noodle-cookie-control-two"]);
    assert.deepEqual(directNoodles(await lookup("cookie")),["cookie-standalone-control"]);
    assert.ok((await lookup("cookie")).related.some(row=>row.id==="cookie-different-noodle-owner"));
    assert.ok(!(await lookup("cookie")).related.some(row=>row.id===noodleCookie.id));
    assert.deepEqual((await client.query("SELECT * FROM substitutions WHERE id=$1",[noodleCookie.id])).rows,[originalNoodleCookie]);
    await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[noodleCookie.id,JSON.stringify({action:"Different authored fixture"})]);
    assert.ok((await lookup("chow mein noodle")).direct.some(row=>row.id===noodleCookie.id),"a later independently authored row is not silently hidden");
    const fixtureOwners = [noodleCookie.ingredientId, "fixture-noodle-pairing-control", "fixture-standalone-cookie"];
    await client.query("DELETE FROM substitutions WHERE ingredient_id IN ($1,$2,$3)", fixtureOwners);
    await client.query("DELETE FROM substitution_ingredients WHERE id IN ($1,$2,$3)", fixtureOwners);
  }
  const wineCoffee = {"id":"1648443d-759b-4796-bdbf-68c6740e44a8","ingredientId":"bfd5a564-3c58-4432-888d-ec797420b22d","text":"coffee (general)","signature":"dessert wine => coffee | context:general","context":"general","components":[{"item":"coffee"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"944a70ee","ingredient_processed_id":"ab2143b4","substitution_original_id":"1308f452","substitution_processed_id":"a0641bf0"}]};
  await client.query(
    "INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,'dessert wine'),('fixture-wine-pairing-control','other dessert drink'),('fixture-coffee-ingredient','coffee')",
    [wineCoffee.ingredientId]);
  await client.query(
    "INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,'general','',$5::jsonb,$6::jsonb)",
    [wineCoffee.id,wineCoffee.ingredientId,wineCoffee.text,wineCoffee.signature,JSON.stringify(wineCoffee.components),JSON.stringify(wineCoffee.provenance)]);
  await client.query(`
    INSERT INTO substitutions(id,ingredient_id,text) VALUES
      ('wine-control-one',$1,'liqueur'), ('wine-control-two',$1,'sparkling wine'),
      ('coffee-different-owner','fixture-wine-pairing-control','coffee (general)'),
      ('coffee-direct-control','fixture-coffee-ingredient','synthetic brewed option');
  `,[wineCoffee.ingredientId]);
  const [originalWineCoffee] = (await client.query("SELECT * FROM substitutions WHERE id=$1",[wineCoffee.id])).rows;
  const directWines = (data: Results) => data.direct.map(row => row.id).sort();
  assert.deepEqual(directWines(await lookup("dessert wine")),["wine-control-one","wine-control-two"]);
  assert.deepEqual(directWines(await search(pageParams("dessert wine"))),["wine-control-one","wine-control-two"]);
  const oldWineResponse = await fetch(legacyUrl + "?" + new URLSearchParams({ingredient:"dessert wine"}));
  assert.equal(oldWineResponse.status,200);
  const oldWine = await oldWineResponse.json() as {items:Row[]};
  assert.deepEqual(oldWine.items.map(row=>row.id).sort(),["wine-control-one","wine-control-two"]);
  assert.deepEqual(directWines(await lookup("coffee")),["coffee-direct-control"]);
  assert.ok((await lookup("coffee")).related.some(row=>row.id==="coffee-different-owner"));
  assert.ok(!(await lookup("coffee")).related.some(row=>row.id===wineCoffee.id));
  assert.deepEqual((await client.query("SELECT * FROM substitutions WHERE id=$1",[wineCoffee.id])).rows,[originalWineCoffee]);
  await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[wineCoffee.id,JSON.stringify({action:"Different authored fixture"})]);
  assert.ok((await lookup("dessert wine")).direct.some(row=>row.id===wineCoffee.id),"a later independently authored row is not silently hidden");
  await client.query("DELETE FROM substitutions WHERE id=$1",[wineCoffee.id]);

  // The two live olive-oil cards were plain catalog-import artifacts. Keep
  // other candidates and any subsequent authored change on the same ID.
  const oilObserved = [
    {"id":"46c9ebd3-f3c7-4888-b45c-8ead2f49a35a","ingredientId":"72bddb72-3100-4126-be3a-c6730721652e","text":"broiler (general)","signature":"olive oil => broiler | context:general","components":[{"item":"broiler"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4a4d754c","ingredient_processed_id":"2722bb7d","substitution_original_id":"b108dcb8","substitution_processed_id":"f868d274"}]},
    {"id":"7640c510-8d42-4821-b41a-37f273f6d710","ingredientId":"72bddb72-3100-4126-be3a-c6730721652e","text":"aluminum foil (general)","signature":"olive oil => aluminum foil | context:general","components":[{"item":"aluminum foil"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4a4d754c","ingredient_processed_id":"2722bb7d","substitution_original_id":"82df40e0","substitution_processed_id":"5ae8fb03"}]},
  ];
  await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,'olive oil'),('fixture-different-cookware','baking dish'),('fixture-aluminum-lookup','aluminum foil')", [oilObserved[0].ingredientId]);
  for (const u of oilObserved) {
    await client.query(
      "INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,'general','',$5::jsonb,$6::jsonb)",
      [u.id,u.ingredientId,u.text,u.signature,JSON.stringify(u.components),JSON.stringify(u.provenance)]);
  }
  await client.query(
    "INSERT INTO substitutions(id,ingredient_id,text,context,components,method) VALUES('oil-reviewed-food',$1,'Canola oil','cooking','[{\"item\":\"canola oil\"}]','{\"action\":\"Use as a cooking oil.\"}'),('oil-different-source','fixture-different-cookware','aluminum foil (general)','lining','[{\"item\":\"aluminum foil\"}]','{\"action\":\"Use as a liner.\"}')",
    [oilObserved[0].ingredientId]);
  async function observedOilRows() {
    return (await client.query("SELECT * FROM substitutions WHERE ingredient_id=$1 ORDER BY id", [oilObserved[0].ingredientId])).rows;
  }
  const originalOilScope = await observedOilRows();
  const forbiddenOilIds = new Set(oilObserved.map(r=>r.id));
  assert.deepEqual((await lookup("olive oil")).direct.map(r=>r.id),["oil-reviewed-food"]);
  assert.ok(!(await lookup("aluminum foil")).related.some(r=>forbiddenOilIds.has(r.id)));
  assert.ok((await lookup("baking dish")).direct.some(r=>r.id==="oil-different-source"));
  for (const params of [{q:"olive oil",limit:"50"},{ingredient:"olive oil",limit:"50"},{q:"aluminum foil",limit:"50"}]) {
    const qs = new URLSearchParams(params as Record<string,string>);
    const result = await fetch(legacyUrl+"?"+qs);
    assert.equal(result.status,200);
    const json = await result.json() as {total:number;items:Row[]};
    assert.equal(json.total,json.items.length);
    assert.ok(!json.items.some(r=>forbiddenOilIds.has(r.id)));
    if (params.q==="aluminum foil") assert.ok(json.items.some(r=>r.id==="oil-different-source"));
    else assert.ok(json.items.some(r=>r.id==="oil-reviewed-food"));
  }
  assert.deepEqual(await observedOilRows(),originalOilScope);
  for (const u of oilObserved) {
    // A null/changed ratio or editor-authored preparation is not the pinned
    // recommendation, so neither row is globally banned by ID or keyword.
    await client.query("UPDATE substitutions SET ratio=NULL WHERE id=$1",[u.id]);
    assert.ok((await lookup("olive oil")).direct.some(r=>r.id===u.id));
    await client.query("UPDATE substitutions SET ratio='',method=$2::jsonb WHERE id=$1",[u.id,JSON.stringify({action:"fixture editorial follow-up"})]);
    assert.ok((await lookup("olive oil")).direct.some(r=>r.id===u.id));
    await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[u.id]);
  }
  assert.deepEqual((await lookup("olive oil")).direct.map(r=>r.id),["oil-reviewed-food"]);
  assert.deepEqual(await observedOilRows(),originalOilScope);

  // Withhold exact malformed imports without changing their stored rows.
  {
    const imports = [
      {"id":"cd521a2c-8a92-4a4d-8658-f08f6dba24fd","ingredientId":"5ab90576-7723-4c4e-ae7a-e04a3a436846","text":"stick (general)","signature":"cranberry => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b415cec4","ingredient_processed_id":"333ce62f","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}],"owner":"cranberry"},
      {"id":"fcf042a9-4496-4309-99fa-d814a2b34edb","ingredientId":"b9f4ec19-198a-4de0-bf6f-adfd62f8451f","text":"stick (general)","signature":"eggplant => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"03248cc4","ingredient_processed_id":"3041aed5","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}],"owner":"eggplant"},
      {"id":"934e015f-1af8-4863-89eb-b186b09d8d98","ingredientId":"eed59b3e-ba3f-45d5-b682-0a5910af8497","text":"stick (general)","signature":"ground ham => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3a3dac3c","ingredient_processed_id":"64a52b0f","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}],"owner":"ground ham"},
      {"id":"391cefd4-b785-4c3e-b02e-d2f6c1e39e07","ingredientId":"f066949c-a610-4b86-9360-1491c2b72e85","text":"stick (general)","signature":"prune => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f0686c51","ingredient_processed_id":"459a1cc3","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}],"owner":"prune"},
      {"id":"679093c3-a7e6-4826-9e31-9de82b503470","ingredientId":"3540cc85-8cd0-4d5e-aafe-b62dcd3e8946","text":"stick (general)","signature":"rice => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c973ea82","ingredient_processed_id":"0ab9a03c","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}],"owner":"rice"},
      {"id":"8e6abfc3-489c-450f-9607-1748fe727215","ingredientId":"61eefa90-640c-47af-a8f4-255b446ffa67","text":"stick (general)","signature":"vegetable broth => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5b04b984","ingredient_processed_id":"586f1e59","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}],"owner":"vegetable broth"},
      {"id":"5def06f5-cc67-4573-a7bb-bfe45581a83c","ingredientId":"07997bf9-0c24-4e9c-aa1c-361856746fce","text":"stick (general)","signature":"zucchini => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2326db68","ingredient_processed_id":"401de327","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}],"owner":"zucchini"},
      {"id":"a4235399-b98b-44f8-b0a7-f489dc161c75","ingredientId":"9d275301-72ca-4aa7-83dc-f61c12684dc2","text":"soup (general)","signature":"frankfurter => soup | context:general","context":"general","components":[{"item":"soup"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e975a040","ingredient_processed_id":"8f771f48","substitution_original_id":"97753bc5","substitution_processed_id":"c5c66ef1"}],"owner":"frankfurter"},
      {"id":"ac2f82a1-3f8d-4d48-b7f4-b242e93a8681","ingredientId":"370150e3-09c2-4965-b61c-0ca6f7a9b666","text":"hand (general)","signature":"maroille => hand | context:general","context":"general","components":[{"item":"hand"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":null,"ingredient_processed_id":"d9905b08","substitution_original_id":"4d676fde","substitution_processed_id":"e778537c"}],"owner":"maroille"},
      {"id": "896dda9d-b623-4dd4-8080-f6d4652b998d", "ingredientId": "747059ed-5ca3-4925-9abc-eb51a97e140b", "text": "stick (general)", "signature": "zucchini => stick | context:general", "context": "general", "components": [{"item": "stick"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "2326db68", "ingredient_processed_id": "401de327", "substitution_original_id": "a2cdbd8f", "substitution_processed_id": "529c36f9"}], "owner": "zucchini"},
      {"id": "b9540738-11cf-4117-bfde-e5b025126da0", "ingredientId": "f0affd5f-9908-4ad4-a28b-bf989fd2a9c9", "text": "stick (general)", "signature": "vegetable broth => stick | context:general", "context": "general", "components": [{"item": "stick"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "5b04b984", "ingredient_processed_id": "586f1e59", "substitution_original_id": "a2cdbd8f", "substitution_processed_id": "529c36f9"}], "owner": "vegetable broth"},
    ];
    for (const row of imports) {
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [row.ingredientId,row.owner]);
      await client.query(`INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance)
        VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb),($8,$2,'Reviewed food fixture',$8,'cooking','','[]','[]')`,
        [row.id,row.ingredientId,row.text,row.signature,row.context,JSON.stringify(row.components),JSON.stringify(row.provenance),row.id+"-control"]);
    }
    const snapshot = async () => (await client.query("SELECT * FROM substitutions WHERE id=ANY($1::text[]) ORDER BY id", [imports.map(row=>row.id)])).rows;
    const before = await snapshot();
    const withheld = new Set(imports.map(row=>row.id));
    assert.equal(before.length,11);
    for (const row of imports) {
      const controls = imports.filter(peer=>peer.owner===row.owner).map(peer=>peer.id+"-control").sort();
      assert.deepEqual((await lookup(row.owner)).direct.map(x=>x.id),controls.slice(0,1));
      assert.deepEqual((await search(pageParams(row.owner))).direct.map(x=>x.id),controls.slice(0,1));
      const legacy = await fetch(legacyUrl + "?" + new URLSearchParams({ingredient:row.owner}));
      assert.equal(legacy.status,200);
      assert.deepEqual((await legacy.json() as {items:Row[]}).items.map(x=>x.id),controls.slice(0,1));
    }
    for (const item of new Set(imports.map(row=>row.components[0].item))) {
      assert.ok(!(await lookup(item)).related.some(x=>withheld.has(x.id)));
    }
    assert.deepEqual(await snapshot(), before);
    for (const row of imports) {
      await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[row.id,JSON.stringify({action:"Different, reviewed fixture"})]);
      assert.ok((await lookup(row.owner)).direct.some(x=>x.id===row.id));
      await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[row.id]);
    }
    assert.deepEqual(await snapshot(), before);
    for (const row of imports) {
      await client.query("DELETE FROM substitutions WHERE ingredient_id=$1",[row.ingredientId]);
      await client.query("DELETE FROM substitution_ingredients WHERE id=$1",[row.ingredientId]);
    }
  }

  // Non-ingredients imported into two separately pinned pepper recommendations.
  const pepperEquipment = [
    {"id":"03020252-a3e3-44a8-86f8-7924e39f8b14","source":"banana pepper","ingredientId":"f2a8a7e5-6ef8-410e-a5dc-bb084e4f255b","text":"jar (seasoning)","signature":"banana pepper => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a5cc07ce","ingredient_processed_id":"24915694","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
    {"id":"e7fab6d9-012f-4ddd-99fa-e81195fde653","source":"habanero pepper","ingredientId":"037b2061-bbc1-40eb-abad-b9a36a191122","text":"cheesecloth (dairy)","signature":"habanero pepper => cheesecloth | context:dairy","context":"dairy","components":[{"item":"cheesecloth"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2e9d886c","ingredient_processed_id":"93a4c486","substitution_original_id":"7c4fbdcb","substitution_processed_id":"ec833447"}]},
  ];
  for (const [index, row] of pepperEquipment.entries()) {
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)", [row.ingredientId,row.source]);
    const control = "fixture-pepper-food-" + index;
    await client.query(`
      INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES
      ($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb),
      ($8,$2,'Another edible pepper','fixture only','cooking','', '[]','[]')
    `, [row.id,row.ingredientId,row.text,row.signature,row.context,JSON.stringify(row.components),JSON.stringify(row.provenance),control]);
    const raw = async () => (await client.query("SELECT * FROM substitutions WHERE id=$1",[row.id])).rows;
    const before = await raw();
    assert.deepEqual((await lookup(row.source)).direct.map(x=>x.id),[control]);
    const tip = await lookup(row.components[0].item);
    assert.ok(!tip.related.some(x=>x.id===row.id));
    const query = new URLSearchParams({ingredient:row.source,limit:"100"});
    const legacy = await (await fetch(legacyUrl+"?"+query)).json() as {total:number;items:Row[]};
    assert.deepEqual(legacy.items.map(x=>x.id),[control]);
    assert.equal(legacy.total,1);
    assert.deepEqual(await raw(),before);
    await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[row.id,JSON.stringify({action:"Fixture editorial preparation change."})]);
    assert.ok((await lookup(row.source)).direct.some(x=>x.id===row.id));
    await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[row.id]);
    assert.deepEqual(await raw(),before);
  }
  await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ('fixture-anaheim','anaheim chili'),('fixture-dried-anaheim','dried anaheim pepper')");
  await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES('fixture-anaheim-swap','fixture-anaheim','Fresh pepper fixture'),('fixture-dried-anaheim-swap','fixture-dried-anaheim','Dried pepper fixture')");
  const anaheim = await lookup("anaheim chili");
  assert.deepEqual(anaheim.direct.map(r=>r.id),["fixture-anaheim-swap"]);
  for(const alias of ["anaheim chile","anaheim pepper"]) assert.deepEqual((await lookup(alias)).direct,anaheim.direct);
  assert.deepEqual((await lookup("fresh anaheim pepper")).direct,[]);
  assert.deepEqual((await lookup("dried anaheim pepper")).direct.map(r=>r.id),["fixture-dried-anaheim-swap"]);
  await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES('fixture-exact-anaheim-pepper','anaheim pepper')");
  await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES('fixture-exact-anaheim-swap','fixture-exact-anaheim-pepper','Exact source fixture')");
  assert.deepEqual((await lookup("anaheim pepper")).direct.map(r=>r.id),["fixture-exact-anaheim-swap"]);
  assert.deepEqual((await lookup("anaheim chile")).direct,anaheim.direct);

  // In source panel p431, green modifies plantain ripeness. The imported
  // bare color is not a food. Neither the green plantain source nor any
  // edited same-ID row is excluded. No authoring or ratio change occurs.
  const plantainFragment = {"id":"a250d6ec-134d-4c1e-8000-218b40152ff8","ingredientId":"f60ae7f3-af8e-4ab7-8504-cf566ec5e6ac","text":"green (general)","signature":"plantain => green | context:general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f56e42c2","ingredient_processed_id":"51b3c194","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}]};
  await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,'plantain'),('96bb4157-9f74-4fc3-a7bd-e9db72555a69','green plantain'),('fixture-edible-greens','greens')",[plantainFragment.ingredientId]);
  await client.query(
    "INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,'general','',$5::jsonb,$6::jsonb)",
    [plantainFragment.id,plantainFragment.ingredientId,plantainFragment.text,plantainFragment.signature,JSON.stringify(plantainFragment.components),JSON.stringify(plantainFragment.provenance)]);
  await client.query(
    "INSERT INTO substitutions(id,ingredient_id,text,context) VALUES('plantain-food-control',$1,'potato','cooking'),('green-plantain-qualified','96bb4157-9f74-4fc3-a7bd-e9db72555a69','yellow plantain','cooking'),('edible-greens-control','fixture-edible-greens','kale','cooking')",
    [plantainFragment.ingredientId]);
  const readPlantainFragment = async () => (await client.query("SELECT * FROM substitutions WHERE id=$1",[plantainFragment.id])).rows;
  const initialPlantainFragment = await readPlantainFragment();
  assert.deepEqual((await lookup("plantain")).direct.map(r=>r.id),["plantain-food-control"]);
  assert.deepEqual((await lookup("green plantain")).direct.map(r=>r.id),["green-plantain-qualified"]);
  assert.deepEqual((await lookup("greens")).direct.map(r=>r.id),["edible-greens-control"]);
  assert.ok(!(await lookup("green")).related.some(r=>r.id===plantainFragment.id));
  for (const params of [{q:"plantain",limit:"50"},{ingredient:"plantain",limit:"50"},{q:"green",limit:"50"}]) {
    const result=await fetch(legacyUrl+"?"+new URLSearchParams(params as Record<string,string>));
    assert.equal(result.status,200);
    const data=await result.json() as {items:Row[]};
    assert.ok(!data.items.some(r=>r.id===plantainFragment.id));
    if (params.q!=="green") assert.ok(data.items.some(r=>r.id==="plantain-food-control"));
  }
  assert.deepEqual(await readPlantainFragment(),initialPlantainFragment);
  for (const statement of [
    "UPDATE substitutions SET components='[{\"item\":\"green plantain\"}]' WHERE id=$1",
    "UPDATE substitutions SET method='{\"action\":\"Reviewed preparation\"}' WHERE id=$1",
  ]) {
    await client.query(statement,[plantainFragment.id]);
    assert.ok((await lookup("plantain")).direct.some(r=>r.id===plantainFragment.id));
    await client.query("UPDATE substitutions SET components=$2::jsonb, method='{}'::jsonb WHERE id=$1",[plantainFragment.id,JSON.stringify(plantainFragment.components)]);
  }
  assert.deepEqual((await lookup("plantain")).direct.map(r=>r.id),["plantain-food-control"]);
  assert.deepEqual(await readPlantainFragment(),initialPlantainFragment);


  {
    // Only the raw green-plantain import is hidden; salt and other plantain rows stay visible.
    const pin = {"id":"a04048d4-b32c-4f3d-94c4-23ff2d7c08f5","ingredientId":"96bb4157-9f74-4fc3-a7bd-e9db72555a69","text":"salt (general)","signature":"green plantain => salt | context:general","context":"general","components":[{"item":"salt"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"57cc410d","ingredient_processed_id":"4f148925","substitution_original_id":"305e275e","substitution_processed_id":"31c14cda"}]};
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ('fixture-plantain-salt','fixture salted dish')");
    await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
      [pin.id,pin.ingredientId,pin.text,pin.signature,pin.context,JSON.stringify(pin.components),JSON.stringify(pin.provenance)]);
    await client.query(`
      INSERT INTO substitutions(id,ingredient_id,text,components,diet_tags) VALUES
        ('plantain-salt-control','fixture-plantain-salt','Rehearsal salt','[{"item":"salt"}]','[]');
    `);
    const readPin=async()=> (await client.query("SELECT * FROM substitutions WHERE id=$1",[pin.id])).rows;
    const original=await readPin();
    assert.deepEqual((await lookup("green plantain")).direct.map(r=>r.id),["green-plantain-qualified"]);
    assert.deepEqual((await lookup("green plantain","vegan")).direct,[]);
    assert.deepEqual((await lookup("plantain")).direct.map(r=>r.id),["plantain-food-control"]);
    assert.deepEqual((await lookup("fixture salted dish")).direct.map(r=>r.id),["plantain-salt-control"]);
    const salt=await lookup("salt");
    assert.ok(!salt.related.some(r=>r.id===pin.id));
    assert.ok(salt.related.some(r=>r.id==="plantain-salt-control"));
    for (const q of ["green plantain","salt"]) {
      const response=await fetch(legacyUrl+"?"+new URLSearchParams({q,limit:"80"}));
      assert.equal(response.status,200);
      const legacy=await response.json() as {items:Row[]};
      assert.ok(!legacy.items.some(r=>r.id===pin.id));
    }
    await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[pin.id,JSON.stringify({action:"Curated detail to preserve"})]);
    assert.deepEqual(new Set((await lookup("green plantain")).direct.map(r=>r.id)),new Set([pin.id,"green-plantain-qualified"]));
    await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[pin.id]);
    assert.deepEqual(await readPin(),original);
    assert.deepEqual((await lookup("green plantain")).direct.map(r=>r.id),["green-plantain-qualified"]);
    await client.query(`DELETE FROM substitutions WHERE id IN ('plantain-salt-control',$1)`,[pin.id]);
    await client.query("DELETE FROM substitution_ingredients WHERE id='fixture-plantain-salt'");
  }

  {
    // Hide only the pinned raw fragment, including reverse and legacy views.
    const pin = {"id":"bf59de04-d12f-4a12-8b02-f3c7b8d11840","ingredientId":"6074e1eb-3869-4339-ac9a-ce722002647f","text":"chip (general)","signature":"dried currant => chip | context:general","components":[{"item":"chip"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"58356d69","ingredient_processed_id":"0daff422","substitution_original_id":"f066e462","substitution_processed_id":"25122e83"}]};
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,'dried currant'), ('currant-chip-food','fixture cookie filling')",[pin.ingredientId]);
    await client.query(`
      INSERT INTO substitutions(id,ingredient_id,text,components,diet_tags) VALUES
        ('currant-dried-raisin',$1,'Raisin','[{"item":"raisin"}]','["vegan"]'),
        ('currant-chip-control','currant-chip-food','Chip','[{"item":"chip"}]','[]');
    `, [pin.ingredientId]);
    const getLegacyIds = async () => {
      const response = await fetch(legacyUrl+"?"+new URLSearchParams({q:"dried currant",limit:"80"}));
      assert.equal(response.status,200);
      const legacy = await response.json() as {items:Row[]};
      return legacy.items.map(r=>r.id).sort();
    };
    const directBefore = (await lookup("dried currant")).direct.map(r=>r.id);
    const veganBefore = (await lookup("dried currant","vegan")).direct.map(r=>r.id);
    const legacyBefore = await getLegacyIds();
    assert.ok(directBefore.includes("currant-dried-raisin"));
    assert.ok(veganBefore.includes("currant-dried-raisin"));
    assert.ok(legacyBefore.includes("currant-dried-raisin"));
    await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,'general','',$5::jsonb,$6::jsonb)",
      [pin.id,pin.ingredientId,pin.text,pin.signature,JSON.stringify(pin.components),JSON.stringify(pin.provenance)]);
    const readPin = async () => (await client.query("SELECT * FROM substitutions WHERE id=$1",[pin.id])).rows;
    const original = await readPin();
    assert.equal(original.length,1);
    assert.deepEqual((await lookup("dried currant")).direct.map(r=>r.id),directBefore);
    assert.deepEqual((await lookup("dried currant","vegan")).direct.map(r=>r.id),veganBefore);
    const reverse = (await lookup("chip")).related.map(r=>r.id);
    assert.ok(!reverse.includes(pin.id));
    assert.ok(reverse.includes("currant-chip-control"));
    assert.deepEqual(await getLegacyIds(),legacyBefore);
    await client.query("UPDATE substitutions SET ratio='1:1' WHERE id=$1",[pin.id]);
    assert.deepEqual(new Set((await lookup("dried currant")).direct.map(r=>r.id)),new Set([...directBefore,pin.id]));
    await client.query("UPDATE substitutions SET ratio='' WHERE id=$1",[pin.id]);
    assert.deepEqual(await readPin(),original);
    await client.query("DELETE FROM substitutions WHERE id IN ('currant-dried-raisin','currant-chip-control',$1)",[pin.id]);
    await client.query("DELETE FROM substitution_ingredients WHERE id IN ('currant-chip-food',$1)",[pin.ingredientId]);
  }

  // P403 has no standalone Green or Stick option for fresh parsley.
  // The exact legacy import is hidden, not edited or deleted.
  const parsleyFragments = [{"id":"69ec5eae-710d-487f-9e5d-1cef6985997d","ingredientId":"a456488f-7973-4f24-9ed1-731bca070bdb","text":"stick (seasoning)","signature":"fresh parsley => stick | context:seasoning","context":"seasoning","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"05ce0b22","ingredient_processed_id":"1faff5d2","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}]},{"id":"971208cc-95b4-4707-87af-3b27c5255898","ingredientId":"a456488f-7973-4f24-9ed1-731bca070bdb","text":"green (seasoning)","signature":"fresh parsley => green | context:seasoning","context":"seasoning","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"05ce0b22","ingredient_processed_id":"1faff5d2","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}]}];
  const parsleySource = parsleyFragments[0].ingredientId;
  await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,'fresh parsley'),('fixture-dried-parsley','dried parsley')",[parsleySource]);
  for(const f of parsleyFragments){
    await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
      [f.id,f.ingredientId,f.text,f.signature,f.context,JSON.stringify(f.components),JSON.stringify(f.provenance)]);
  }
  await client.query("INSERT INTO substitutions(id,ingredient_id,text,context) VALUES ('parsley-herb-control',$1,'fresh chervil','cooking'),('dried-parsley-control','fixture-dried-parsley','dried chervil','cooking')",[parsleySource]);
  const fragmentIds=parsleyFragments.map(f=>f.id);
  const storedFragments=async()=> (await client.query("SELECT * FROM substitutions WHERE id=ANY($1::text[]) ORDER BY id",[fragmentIds])).rows;
  const originalFragments=await storedFragments();
  assert.deepEqual((await lookup("fresh parsley")).direct.map(x=>x.id),["parsley-herb-control"]);
  assert.deepEqual((await lookup("dried parsley")).direct.map(x=>x.id),["dried-parsley-control"]);
  for(const term of ["fresh parsley","green","stick"]){
    assert.ok(!(await lookup(term)).related.some(x=>fragmentIds.includes(x.id)));
    const response=await fetch(legacyUrl+"?"+new URLSearchParams({q:term,limit:"50"}));
    assert.equal(response.status,200);
    const legacy=await response.json() as {items:Row[]};
    assert.ok(!legacy.items.some(x=>fragmentIds.includes(x.id)));
    if(term==="fresh parsley")assert.ok(legacy.items.some(x=>x.id==="parsley-herb-control"));
  }
  for(const id of fragmentIds){
    await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[id,JSON.stringify({action:"Manual culinary qualification"})]);
    assert.ok((await lookup("fresh parsley")).direct.some(x=>x.id===id));
    await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[id]);
  }
  assert.deepEqual(await storedFragments(),originalFragments);
  assert.deepEqual((await lookup("fresh parsley")).direct.map(x=>x.id),["parsley-herb-control"]);


  {
    // The unqualified fragments are not the measured/qualified chocolate options.
    const fragments = [{"id":"1bc64321-ea1b-4c9a-8c20-ac27a4a76ab3","text":"stick (general)","signature":"semisweet chocolate => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f1533dc8","ingredient_processed_id":"f1208227","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}],"ingredientId":"44a9c988-020d-4d0c-8194-9b3b2c7e11e7"},{"id":"50a45006-1a09-4987-b157-543dced25638","text":"alcohol (general)","signature":"semisweet chocolate => alcohol | context:general","context":"general","components":[{"item":"alcohol"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f1533dc8","ingredient_processed_id":"f1208227","substitution_original_id":"7ac6c365","substitution_processed_id":"6b5cad7c"}],"ingredientId":"44a9c988-020d-4d0c-8194-9b3b2c7e11e7"},{"id":"b5962eba-3776-4f9b-90ec-2a021b005d03","text":"chip (general)","signature":"semisweet chocolate => chip | context:general","context":"general","components":[{"item":"chip"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f1533dc8","ingredient_processed_id":"f1208227","substitution_original_id":"f066e462","substitution_processed_id":"25122e83"}],"ingredientId":"44a9c988-020d-4d0c-8194-9b3b2c7e11e7"}];
    const source = fragments[0].ingredientId;
    const ids = fragments.map(f => f.id);
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,'semisweet chocolate')",[source]);
    for (const f of fragments) {
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
        [f.id,source,f.text,f.signature,f.context,JSON.stringify(f.components),JSON.stringify(f.provenance)]);
    }
    await client.query("INSERT INTO substitutions(id,ingredient_id,text,context) VALUES ('semisweet-chip-control',$1,'semisweet chocolate chip','general'),('semisweet-bar-control',$1,'bittersweet chocolate','baking')",[source]);
    const original = async () => (await client.query("SELECT * FROM substitutions WHERE id=ANY($1::text[]) ORDER BY id",[ids])).rows;
    const before = await original();
    assert.deepEqual((await lookup("semisweet chocolate")).direct.map(x=>x.id).sort(),["semisweet-bar-control","semisweet-chip-control"]);
    for (const term of ["semisweet chocolate","chip","alcohol","stick"]) {
      assert.ok(!(await lookup(term)).related.some(x=>ids.includes(x.id)));
      const response=await fetch(legacyUrl+"?"+new URLSearchParams({q:term,limit:"50"}));
      assert.equal(response.status,200);
      const legacy=await response.json() as {items:Row[]};
      assert.ok(!legacy.items.some(x=>ids.includes(x.id)));
      if (term==="semisweet chocolate") assert.ok(legacy.items.some(x=>x.id==="semisweet-chip-control"));
    }
    for (const id of ids) {
      await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[id,JSON.stringify({action:"Edited guidance"})]);
      assert.ok((await lookup("semisweet chocolate")).direct.some(x=>x.id===id));
      await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[id]);
    }
    assert.deepEqual(await original(),before);
  }


  {
    // An appliance is not unsweetened chocolate; a bare stick is not dark sesame oil.
    const fragments = [{"id":"5d43c441-b00d-4285-80a7-753be11ac5a2","text":"broiler (general)","signature":"unsweetened chocolate => broiler | context:general","context":"general","components":[{"item":"broiler"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f16694d6","ingredient_processed_id":"e8280191","substitution_original_id":"b108dcb8","substitution_processed_id":"f868d274"}],"ingredientId":"5e9826da-2174-4ba5-b2c8-51b02c5a8aa1","source":"Unsweetened chocolate","control":"bittersweet chocolate","controlId":"unsweetened-chocolate-control"},{"id":"a2fd7e0a-bc69-4f7d-b40b-d0c84a7953a9","text":"stick (general)","signature":"dark sesame oil => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"d88de27f","ingredient_processed_id":"662384d3","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}],"ingredientId":"4a7c53df-eed2-4830-9eb7-ecc7984c5ceb","source":"dark sesame oil","control":"peanut oil","controlId":"dark-sesame-control"}];
    for (const f of fragments) {
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)",[f.ingredientId,f.source]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
        [f.id,f.ingredientId,f.text,f.signature,f.context,JSON.stringify(f.components),JSON.stringify(f.provenance)]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,context) VALUES($1,$2,$3,'cooking')",[f.controlId,f.ingredientId,f.control]);
      const read=async()=>(await client.query("SELECT * FROM substitutions WHERE id=$1",[f.id])).rows;
      const before=await read();
      assert.deepEqual((await lookup(f.source)).direct.map(x=>x.id),[f.controlId]);
      assert.ok(!(await lookup(f.components[0].item)).related.some(x=>x.id===f.id));
      for (const params of [{ingredient:f.source,limit:"50"},{q:f.source,limit:"50"},{q:f.components[0].item,limit:"50"}]) {
        const response=await fetch(legacyUrl+"?"+new URLSearchParams(params));
        assert.equal(response.status,200);
        const data=await response.json() as {items:Row[]};
        assert.ok(!data.items.some(x=>x.id===f.id));
        if(params.ingredient===f.source)assert.ok(data.items.some(x=>x.id===f.controlId));
      }
      await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[f.id,JSON.stringify({action:"Reviewed editorial edit"})]);
      assert.ok((await lookup(f.source)).direct.some(x=>x.id===f.id));
      await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[f.id]);
      assert.deepEqual(await read(),before);
    }
  }

  {
    // A bare jar is not a swap for these ingredients. Exact row pins do not hide other uses.
    const fragments = [{"id":"85cea361-3957-49a1-8a9a-0cada17d5f37","text":"jar (general)","signature":"scallion => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"65f5c446","ingredient_processed_id":"9c72e8ae","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"3e7183bc-ad8e-4e44-b718-945d82def80b","source":"scallion","control":"green onion","controlId":"scallion-food-control"},{"id":"0bc77c73-c667-404a-b885-6523675843ad","text":"jar (general)","signature":"summer savory => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4c26702a","ingredient_processed_id":"c3b91428","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"fd114417-e0e3-425c-bbf6-67ffabd2839d","source":"summer savory","control":"thyme","controlId":"summer-savory-food-control"}];
    for (const f of fragments) {
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)",[f.ingredientId,f.source]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
        [f.id,f.ingredientId,f.text,f.signature,f.context,JSON.stringify(f.components),JSON.stringify(f.provenance)]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,context) VALUES($1,$2,$3,'cooking')",[f.controlId,f.ingredientId,f.control]);
      const read=async()=>(await client.query("SELECT * FROM substitutions WHERE id=$1",[f.id])).rows;
      const before=await read();
      const valid = f.source === "scallion" ? ["scallion-direct", f.controlId] : [f.controlId];
      assert.deepEqual((await lookup(f.source)).direct.map(x=>x.id).sort(),valid.sort());
      assert.ok(!(await lookup(f.components[0].item)).related.some(x=>x.id===f.id));
      for (const params of [{ingredient:f.source,limit:"50"},{q:f.source,limit:"50"},{q:f.components[0].item,limit:"50"}]) {
        const response=await fetch(legacyUrl+"?"+new URLSearchParams(params));
        assert.equal(response.status,200);
        const data=await response.json() as {items:Row[]};
        assert.ok(!data.items.some(x=>x.id===f.id));
        if(params.ingredient===f.source)assert.ok(data.items.some(x=>valid.includes(x.id)), JSON.stringify({source:f.source, matched:data.items.map(x=>x.id)}));
      }
      await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[f.id,JSON.stringify({action:"Reviewed editorial edit"})]);
      assert.ok((await lookup(f.source)).direct.some(x=>x.id===f.id));
      await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[f.id]);
      assert.deepEqual(await read(),before);
    }
  }


  {
    const fragments = [{"id":"1da5265d-7e8c-4ead-bfe6-2953a7b44b12","ingredientId":"d37eb58c-e6fd-4c6e-a64d-6f89a9c3f224","text":"fat (general)","signature":"tahini => fat | context:general","context":"general","components":[{"item":"fat"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f02586dd","ingredient_processed_id":"8d78e990","substitution_original_id":"4fb4d8f2","substitution_processed_id":"5ae8fb03"}]},{"id":"a4655ebe-747e-4e85-b14c-0cc933adbdcc","ingredientId":"c0e8e3b3-7346-4fcb-b276-10831cacbd7d","text":"bitter (general)","signature":"tahini => bitter | context:general","context":"general","components":[{"item":"bitter"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f02586dd","ingredient_processed_id":"8d78e990","substitution_original_id":"e237579a","substitution_processed_id":"5ae8fb03"}]},{"id":"afc664be-e4ee-4709-adc4-db862e15e803","ingredientId":"c0e8e3b3-7346-4fcb-b276-10831cacbd7d","text":"fat (general)","signature":"tahini => fat | context:general","context":"general","components":[{"item":"fat"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f02586dd","ingredient_processed_id":"8d78e990","substitution_original_id":"4fb4d8f2","substitution_processed_id":"5ae8fb03"}]},{"id":"f44aa733-46f5-46e8-b309-fd2a7551f5ee","ingredientId":"d37eb58c-e6fd-4c6e-a64d-6f89a9c3f224","text":"bitter (general)","signature":"tahini => bitter | context:general","context":"general","components":[{"item":"bitter"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f02586dd","ingredient_processed_id":"8d78e990","substitution_original_id":"e237579a","substitution_processed_id":"5ae8fb03"}]}];
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,'tahini'),($2,'tahini'),('tahini-fragment-control-source','fixture unrelated sauce')", [...new Set(fragments.map(x=>x.ingredientId))]);
    for (const f of fragments) {
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
        [f.id,f.ingredientId,f.text,f.signature,f.context,JSON.stringify(f.components),JSON.stringify(f.provenance)]);
    }
    await client.query("INSERT INTO substitutions(id,ingredient_id,text,context) VALUES('tahini-keep-1',$1,'Fixture keep one','general'),('tahini-keep-2',$2,'Fixture keep two','general'),('tahini-other','tahini-fragment-control-source','fat (general)','general')", [...new Set(fragments.map(x=>x.ingredientId))]);
    const ids = fragments.map(x=>x.id);
    const read = async () => (await client.query("SELECT * FROM substitutions WHERE id=ANY($1::text[]) ORDER BY id",[ids])).rows;
    const before = await read();
    assert.equal(before.length,4);
    assert.deepEqual((await lookup("tahini")).direct.map(x=>x.id).sort(),["tahini-keep-1","tahini-keep-2"]);
    assert.deepEqual((await lookup("fixture unrelated sauce")).direct.map(x=>x.id),["tahini-other"]);
    for (const word of ["fat","bitter"]) assert.ok(!(await lookup(word)).related.some(x=>ids.includes(x.id)));
    for (const params of [{ingredient:"tahini",limit:"50"},{q:"tahini",limit:"50"},{q:"fat",limit:"50"},{q:"bitter",limit:"50"}]) {
      const res = await fetch(legacyUrl+"?"+new URLSearchParams(params));
      assert.equal(res.status,200);
      const data = await res.json() as {items: Row[]};
      assert.ok(!data.items.some(x=>ids.includes(x.id)));
      const keepers = ["tahini-keep-1", "tahini-keep-2"];
      if ("ingredient" in params) {
        assert.equal(data.items.length, 1, "the legacy exact filter selects one owner");
        assert.ok(keepers.includes(data.items[0].id));
      }
      if (params.q === "tahini") {
        assert.deepEqual(data.items.map(x=>x.id).sort(), keepers, "legacy text search covers both owners");
      }
    }
    for (const f of fragments) {
      await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[f.id,JSON.stringify({action:"Fixture editorial edit"})]);
      assert.ok((await lookup("tahini")).direct.some(x=>x.id===f.id));
      await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[f.id]);
    }
    assert.deepEqual(await read(),before);
  }

  {
    const pin = {"id":"f0e6729c-21b7-4663-bf4a-d2474c2a0981","ingredientId":"0d7d908a-43f3-460c-bc30-d902c91e2fcf","text":"green (general)","signature":"courgette => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"6ba6e787","ingredient_processed_id":"fcd22d52","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}]};
    await client.query(`INSERT INTO substitution_ingredients(id,ingredient) VALUES
      ($1,'courgette'),('courgette-extra','Courgette'),('courgette-plural','courgettes'),
      ('zucchini-a','zucchini'),('zucchini-b','Zucchini'),('other-green','fixture other green')`, [pin.ingredientId]);
    await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
      [pin.id,pin.ingredientId,pin.text,pin.signature,pin.context,JSON.stringify(pin.components),JSON.stringify(pin.provenance)]);
    await client.query(`
      INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES
      ('zucchini-tagged','zucchini-a','Yellow squash','["vegan"]'),
      ('zucchini-other','zucchini-b','Pattypan','[]'),
      ('other-green-row','other-green','green (general)','[]');
      INSERT INTO substitutions(id,ingredient_id,text)
        SELECT 'zucchini-page-' || n,'zucchini-a','Zucchini fixture ' || n FROM generate_series(1,25) n;
    `);
    const read = async () => (await client.query("SELECT * FROM substitutions WHERE id=$1",[pin.id])).rows;
    const before = await read();
    assert.equal(before.length,1);
    const paged = async (q: string) => {
      const p = paramsFor(q);
      p.set("directPages", "1");
      const first = await search(p);
      assert.ok(first.directPage?.nextCursor);
      p.set("directCursor", first.directPage.nextCursor);
      const next = await search(p);
      assert.equal(next.directPage?.nextCursor,null);
      return [...first.direct,...next.direct].map(r=>r.id);
    };
    const canonical = await paged("zucchini");
    assert.equal(canonical.length,27);
    for (const q of ["courgette", "courgettes"]) {
      assert.deepEqual(await paged(q),canonical);
      assert.deepEqual((await lookup(q,"vegan")).direct.map(r=>r.id),["zucchini-tagged"]);
      for (const key of ["ingredient","q"]) {
        const res = await fetch(legacyUrl+"?"+new URLSearchParams({[key]:q,limit:"50"}));
        assert.equal(res.status,200);
        assert.ok(!((await res.json()) as {items: Row[]}).items.some(r=>r.id===pin.id));
      }
    }
    const green = await lookup("green");
    assert.ok(!green.related.some(r=>r.id===pin.id));
    assert.deepEqual((await lookup("fixture other green")).direct.map(r=>r.id),["other-green-row"]);
    await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ('curated-courgette','courgette-extra','Curated exact swap'),('curated-courgettes','courgette-plural','Curated plural swap')");
    for (const [q,id] of [["courgette","curated-courgette"],["courgettes","curated-courgettes"]]) {
      assert.deepEqual((await lookup(q)).direct.map(r=>r.id),[id]);
      assert.deepEqual((await lookup(q,"vegan")).direct,[], "filters must not cause alias fall-through");
    }
    await client.query("DELETE FROM substitutions WHERE id IN ('curated-courgette','curated-courgettes')");
    await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[pin.id,JSON.stringify({action:"Fixture reviewed method"})]);
    assert.deepEqual((await lookup("courgette")).direct.map(r=>r.id),[pin.id]);
    await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[pin.id]);
    assert.deepEqual(await read(),before);
  }

  {
    const fragments = [{"id":"a47e0f83-ab7c-44d9-adab-25f1050c2ea5","ingredientId":"49504164-ec1d-4017-805b-a16ecf41d48a","text":"jar (general)","signature":"fresh ginger => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5df549b7","ingredient_processed_id":"2151e4e0","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},{"id":"e67e5a11-781c-47ee-9893-ed14cb209c21","ingredientId":"743e0a57-78d0-4955-af65-6e6ce4f3589a","text":"jar (general)","signature":"gingerroot => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a2d20f3e","ingredient_processed_id":"ccee1df5","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}];
    const words = ["fresh ginger", "gingerroot"];
    const ids = fragments.map(f => f.id);
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$3),($2,$4),('ginger-packaging-control','fixture packaging control')", [...fragments.map(f => f.ingredientId), ...words]);
    for (const [idx,f] of fragments.entries()) {
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
        [f.id,f.ingredientId,f.text,f.signature,f.context,JSON.stringify(f.components),JSON.stringify(f.provenance)]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,context) VALUES($1,$2,'Sliced galangal','general')", ["ginger-packaging-keep-" + idx,f.ingredientId]);
    }
    await client.query("INSERT INTO substitutions(id,ingredient_id,text,context) VALUES('ginger-jar-unrelated','ginger-packaging-control','jar (general)','general')");
    const read = async () => (await client.query("SELECT * FROM substitutions WHERE id=ANY($1::text[]) ORDER BY id",[ids])).rows;
    const before = await read();
    assert.equal(before.length,2);
    for (const [idx,word] of words.entries()) {
      assert.deepEqual((await lookup(word)).direct.map(r=>r.id),["ginger-packaging-keep-" + idx]);
      for (const key of ["ingredient","q"]) {
        const res=await fetch(legacyUrl+"?"+new URLSearchParams({[key]:word,limit:"50"}));
        assert.equal(res.status,200);
        const data=await res.json() as {items: Row[]};
        assert.ok(data.items.some(r=>r.id==="ginger-packaging-keep-" + idx));
        assert.ok(!data.items.some(r=>ids.includes(r.id)));
      }
    }
    assert.deepEqual((await lookup("fixture packaging control")).direct.map(r=>r.id),["ginger-jar-unrelated"]);
    assert.ok(!(await lookup("jar")).related.some(r=>ids.includes(r.id)));
    for (const [idx,f] of fragments.entries()) {
      await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[f.id,JSON.stringify({action:"Fixture reviewed method"})]);
      assert.ok((await lookup(words[idx])).direct.some(r=>r.id===f.id));
      await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[f.id]);
    }
    assert.deepEqual(await read(),before);
  }

  {
    // Reviewed bare recipe companions are suppressed for this exact source only.
    const fragments = [{"id":"036e921f-5c15-40b8-964b-3343f9036140","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"steak (general)","signature":"shallot => steak | context:general","context":"general","components":[{"item":"steak"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"dfe98a6a","substitution_processed_id":"7f79c335"}]},{"id":"0d434825-f9ad-4ea9-b642-e601bc9e4750","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"marinated artichoke heart (general)","signature":"shallot => marinated artichoke heart | context:general","context":"general","components":[{"item":"marinated artichoke heart"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"0163237f","substitution_processed_id":"fe0bde27"}]},{"id":"72f0abbe-82a9-46a9-9269-aff86b460736","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"frozen spinach (general)","signature":"shallot => frozen spinach | context:general","context":"general","components":[{"item":"frozen spinach"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"4212813e","substitution_processed_id":"d833bd6a"}]},{"id":"958b2022-5a20-4f60-9639-1cf40761df21","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"button mushroom (general)","signature":"shallot => button mushroom | context:general","context":"general","components":[{"item":"button mushroom"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"a027af5f","substitution_processed_id":"65f935b6"}]},{"id":"a0c9f8bc-b63e-42e7-b392-652d1826d774","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"green capsicum (general)","signature":"shallot => green capsicum | context:general","context":"general","components":[{"item":"green capsicum"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"a10b4292","substitution_processed_id":"b669513b"}]},{"id":"a22c0473-1f80-4804-a4d4-42cd79970dd1","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"chicken breast (general)","signature":"shallot => chicken breast | context:general","context":"general","components":[{"item":"chicken breast"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"664be391","substitution_processed_id":"2e1472fb"}]},{"id":"aea2b219-5ac0-467c-b1e7-2ef4539fd7b3","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"chicken broth (general)","signature":"shallot => chicken broth | context:general","context":"general","components":[{"item":"chicken broth"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"987f0de0","substitution_processed_id":"456ff9ab"}]},{"id":"c86b8a44-e0f8-4493-865d-a8c2cf0c14e7","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"parmigiano (general)","signature":"shallot => parmigiano | context:general","context":"general","components":[{"item":"parmigiano"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"cc05b7fe","substitution_processed_id":"c0d5570d"}]},{"id":"d3f20584-1fff-4892-91c1-603c5ed209f9","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"toast (general)","signature":"shallot => toast | context:general","context":"general","components":[{"item":"toast"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"00307402","substitution_processed_id":"ea1ec411"}]}];
    const sourceId = fragments[0].ingredientId;
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,'shallot'),('companion-other-source','sandwich filling')",[sourceId]);
    await client.query("INSERT INTO substitutions(id,ingredient_id,text,context) VALUES('shallot-valid',\$1,'green onion','cooking'),('companion-unrelated','companion-other-source','chicken breast (general)','general')",[sourceId]);
    for (const f of fragments) {
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
        [f.id,f.ingredientId,f.text,f.signature,f.context,JSON.stringify(f.components),JSON.stringify(f.provenance)]);
    }
    const ids = fragments.map(f=>f.id);
    const read=async()=>(await client.query("SELECT * FROM substitutions WHERE id = ANY($1::text[]) ORDER BY id",[ids])).rows;
    const original=await read();
    assert.equal(original.length,9);
    assert.deepEqual((await lookup("shallot")).direct.map(x=>x.id),["shallot-valid"]);
    assert.deepEqual((await lookup("sandwich filling")).direct.map(x=>x.id),["companion-unrelated"]);
    assert.ok(!(await lookup("chicken breast")).related.some(x=>ids.includes(x.id)));
    for (const params of [{ingredient:"shallot",limit:"50"},{q:"shallot",limit:"50"},{q:"chicken breast",limit:"50"}]) {
      const response=await fetch(legacyUrl+"?"+new URLSearchParams(params));
      assert.equal(response.status,200);
      const data=await response.json() as {items:Row[]};
      assert.ok(!data.items.some(x=>ids.includes(x.id)));
      if ("ingredient" in params) assert.ok(data.items.some(x=>x.id==="shallot-valid"));
    }
    const edit=fragments.find(x=>x.text==="chicken breast (general)")!;
    await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[edit.id,JSON.stringify({action:"Reviewed editorial edit"})]);
    assert.ok((await lookup("shallot")).direct.some(x=>x.id===edit.id));
    await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[edit.id]);
    assert.deepEqual(await read(),original);
  }



  {
    // Exact packaging fragments are invisible to Cook without changing the stored rows.
    const pins = [
      {"id": "ce9a71b8-2709-4678-87ee-1c50d3f62cc9", "text": "jar (dairy)", "signature": "buttermilk => jar | context:dairy", "context": "dairy", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "a23ea31a", "ingredient_processed_id": "b5e6334b", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "4591edaa-5df9-4b2c-a7f0-26edd2556d54"},
      {"id": "db077b61-e1c0-487d-bb3e-11600c38f95f", "text": "jar (general)", "signature": "alfredo sauce => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "44244c41", "ingredient_processed_id": "8cc1aa13", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "ef52cf74-1737-4148-b2d7-ec3f3b2e3e21"},
      {"id": "eaf714f8-0602-4267-aec1-4d763f44ace4", "text": "jar (general)", "signature": "apple jelly => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "4e1e5a5b", "ingredient_processed_id": "fc473e70", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "ab2f9eb8-984b-4966-bbdf-c7ea199e4f20"},
      {"id": "e030406f-e0f2-46f4-b05d-af9c954c10eb", "text": "jar (general)", "signature": "bacon => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "fabbf585", "ingredient_processed_id": "5da77ceb", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "c435413b-8b95-467d-9981-d6c02d237787"},
      {"id": "fee7ca05-8a22-4e46-baa1-e85a9be64f13", "text": "jar (general)", "signature": "beef gravy => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "18f3a045", "ingredient_processed_id": "1743bde7", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "444b3233-8919-4eb6-8665-59bc263db53a"},
      {"id": "59ac9713-bb22-44e6-b6ea-e00639564ee9", "text": "jar (general)", "signature": "boiling water => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "09857dfd", "ingredient_processed_id": "7f325772", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "2de3c655-2a4c-4985-8e51-7324ec37732d"},
      {"id": "9aee85bb-d630-4b1d-882c-65e1dfe4dac4", "text": "jar (general)", "signature": "chicken gravy => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "a12ffefd", "ingredient_processed_id": "3a7d310a", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "750eb6a5-0962-4ce2-84d9-9cedab13841c"},
      {"id": "7e5b3846-cbd4-4121-a43e-f085ad4c8d7f", "text": "jar (general)", "signature": "chili sauce => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "66bd1884", "ingredient_processed_id": "f12755bc", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "a7cbbab0-377a-4a19-b622-a544f82c6b00"},
      {"id": "97076642-5701-45e5-90a2-0e0637073988", "text": "jar (dairy)", "signature": "cream cheese => jar | context:dairy", "context": "dairy", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "ec42e9d4", "ingredient_processed_id": "f8c9cdc1", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "38b77412-aeb5-47cd-8a29-9a8f69c42400"},
      {"id": "50f513a3-45a4-47cf-8be0-f0a47f8a53fc", "text": "jar (general)", "signature": "diced tomato => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "243452ca", "ingredient_processed_id": "b9dd7860", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "d9fcdab6-98e6-4c47-8cfb-880490ee1676"},
      {"id": "f83a7060-c2f2-43bb-b31f-636c47b3ef7c", "text": "jar (seasoning)", "signature": "dried basil => jar | context:seasoning", "context": "seasoning", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "d5380040", "ingredient_processed_id": "74fc2e3e", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "670a563f-1658-42d5-89d6-169f15246311"},
      {"id": "008492f1-60c8-4e7f-b49d-e427f89375ab", "text": "jar (general)", "signature": "fresh mushroom => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": null, "ingredient_processed_id": null, "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "46cc9217-7709-45c3-8f77-9f0333c93b41"},
      {"id": "514a4bff-bacb-400f-b6f7-ea4926c9b585", "text": "jar (general)", "signature": "garlic => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "9a028b75", "ingredient_processed_id": "b047271a", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "52906b44-3142-424d-a307-36b7d7fcb05f"},
      {"id": "f26397d3-814f-4178-8dbd-74ba5daa2c17", "text": "jar (general)", "signature": "green onion => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "8e5f81d0", "ingredient_processed_id": "a7831a82", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "f6190946-9d45-4d85-bfbe-6f0008773f6e"},
      {"id": "46373f11-42e5-49fb-a390-9a649c8bdc0e", "text": "jar (general)", "signature": "instant coffee => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "d5d9db1b", "ingredient_processed_id": "5ae8fb03", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "ffaba55e-3a12-43cf-84e0-60739c39b5aa"},
      {"id": "598a9e46-143b-4f85-a21b-10ce66079215", "text": "jar (dairy)", "signature": "marshmallow cream => jar | context:dairy", "context": "dairy", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "c78bda35", "ingredient_processed_id": "ef7f9b90", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "5550b2ed-35df-496b-8e41-ce57007b1f45"},
      {"id": "fa66848e-423b-4e87-9b0d-eea30c8d2550", "text": "jar (general)", "signature": "nutella => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "275c86c1", "ingredient_processed_id": "2fda7837", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "df2a9d98-4fc2-4308-8c44-98e35222b684"},
      {"id": "920e471e-1e7c-4f52-8dc5-ada774804c08", "text": "jar (dairy)", "signature": "peanut butter => jar | context:dairy", "context": "dairy", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "9435ef15", "ingredient_processed_id": "1c06a3ba", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "af2824ad-7dc5-46b1-a8f1-2304d7ec09d7"},
      {"id": "a0267910-fd8d-4f4d-b9c6-cf33dcf4acd9", "text": "jar (general)", "signature": "pizza sauce => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "29fe4583", "ingredient_processed_id": "d651df5e", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "40ec6b13-2844-4c10-a1b0-2c49693d30d8"},
      {"id": "a3e3ec9d-1051-4fea-88f0-98a24966b173", "text": "jar (seasoning)", "signature": "roasted red pepper => jar | context:seasoning", "context": "seasoning", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "9f74f331", "ingredient_processed_id": "5ee1e371", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "b8e65fbb-2fac-4a7a-a534-50ff7d53265c"},
      {"id": "d284a723-3e5c-4925-aa9e-7f78f745d131", "text": "jar (general)", "signature": "salsa => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "286519bb", "ingredient_processed_id": "f66601c5", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "fd077f75-b37e-46ef-8954-4513110c487a"},
      {"id": "2a541bf3-4b71-40cf-b9ca-cc6c315ff184", "text": "jar (general)", "signature": "tomato paste => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "3bcf3fad", "ingredient_processed_id": "87f9deb7", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "d81464c4-48f6-4539-ba1c-5c445c24890b"},
      {"id": "5ffc0873-0c78-4f4c-aef6-0f852875964c", "text": "jar (general)", "signature": "tomato sauce => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "4c20c2e5", "ingredient_processed_id": "3f003ee9", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "8ed59aaa-8d6e-4d96-afb8-b38b7f649303"},
      {"id": "2fadb5fd-351a-4575-865d-0bebacd6850d", "text": "jar (general)", "signature": "vegetable broth => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"ingredient_original_id": "5b04b984", "ingredient_processed_id": "586f1e59", "source": "substitution_pairs.json", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "f0affd5f-9908-4ad4-a28b-bf989fd2a9c9"},
      {"id": "7d1e65d2-6e62-4c40-9bcc-5bed41154289", "ingredientId": "1ab41c16-72a9-4792-93ba-24e29f1e3e51", "text": "jar (general)", "signature": "tomato paste => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "3bcf3fad", "ingredient_processed_id": "87f9deb7", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "sharedWith": "2a541bf3-4b71-40cf-b9ca-cc6c315ff184"},
      {"id": "a42453c1-6844-46fd-bdbb-6e90a1e7df18", "ingredientId": "5bd818c4-6f94-4c4f-b6f0-6ed0742b23cd", "text": "jar (general)", "signature": "tomato sauce => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "4c20c2e5", "ingredient_processed_id": "3f003ee9", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "sharedWith": "5ffc0873-0c78-4f4c-aef6-0f852875964c"},
      {"id": "5e5300ed-fcdf-4703-9e74-43051497a6db", "ingredientId": "61eefa90-640c-47af-a8f4-255b446ffa67", "text": "jar (general)", "signature": "vegetable broth => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "5b04b984", "ingredient_processed_id": "586f1e59", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "sharedWith": "2fadb5fd-351a-4575-865d-0bebacd6850d"},
    ];
    const ids = pins.map(pin => pin.id);
    const snapshot = async () => (await client.query("SELECT * FROM substitutions WHERE id=ANY($1::text[]) ORDER BY id", [ids])).rows;
    const fixtureIndex = (pin: typeof pins[number], index: number) =>
      "sharedWith" in pin ? pins.findIndex(candidate => candidate.id === pin.sharedWith) : index;
    for (const [index, pin] of pins.entries()) {
      const query = "packaging fragment fixture " + fixtureIndex(pin, index);
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)", [pin.ingredientId, query]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
        [pin.id,pin.ingredientId,pin.text,pin.signature,pin.context,JSON.stringify(pin.components),JSON.stringify(pin.provenance)]);
      if (!("sharedWith" in pin)) await client.query("INSERT INTO substitutions(id,ingredient_id,text,context) VALUES($1,$2,'Jarred produce fixture','general')",
        ["packaging-keep-" + index, pin.ingredientId]);
    }
    const before = await snapshot();
    assert.equal(before.length,27);
    for (const [index, pin] of pins.entries()) {
      const sharedIndex = fixtureIndex(pin, index);
      const query = "packaging fragment fixture " + sharedIndex;
      assert.deepEqual((await lookup(query)).direct.map(row => row.id), ["packaging-keep-" + sharedIndex]);
      await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1", [pin.id,JSON.stringify({action:"Edited fixture"})]);
      assert.ok((await lookup(query)).direct.some(row => row.id===pin.id));
      await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1", [pin.id]);
    }
    assert.deepEqual(await snapshot(),before);
    assert.ok(!(await lookup("jar")).related.some(row => ids.includes(row.id)));
  }

  {
    const tacoFragments = [{"id":"3c8212ba-4645-43b0-9cbc-bdd97cc3bc39","ingredientId":"4050bbac-3eae-442c-8c4a-97ec5c4c8366","text":"jar (general)","signature":"taco sauce => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"55cb725f","ingredient_processed_id":"f07f4556","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},{"id":"bece881a-2307-4e9c-938a-f7399bf1cd26","ingredientId":"c90d9e03-e26e-42de-b4b8-26f860dbfcb4","text":"jar (general)","signature":"taco sauce => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"55cb725f","ingredient_processed_id":"f07f4556","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},{"id":"b435668d-4840-478e-9067-ba0bcbb97e83","ingredientId":"30f6d699-7415-4280-ad15-0b055ad3d0a0","text":"ground turkey (seasoning)","signature":"taco seasoning mix => ground turkey | context:seasoning","context":"seasoning","components":[{"item":"ground turkey"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ff2ee9b9","ingredient_processed_id":"538ed060","substitution_original_id":"26378ad4","substitution_processed_id":"63df5a71"}]},{"id":"5f22c159-851c-4d2a-8b78-1d85d4b25db6","ingredientId":"e1f1a495-802d-495b-9146-262c06d559bf","text":"ground turkey (seasoning)","signature":"taco seasoning mix => ground turkey | context:seasoning","context":"seasoning","components":[{"item":"ground turkey"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ff2ee9b9","ingredient_processed_id":"538ed060","substitution_original_id":"26378ad4","substitution_processed_id":"63df5a71"}]},{"id":"947365cb-94dd-4f61-bd2a-a9379e3ce92c","ingredientId":"30f6d699-7415-4280-ad15-0b055ad3d0a0","text":"meat (seasoning)","signature":"taco seasoning mix => meat | context:seasoning","context":"seasoning","components":[{"item":"meat"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ff2ee9b9","ingredient_processed_id":"538ed060","substitution_original_id":"2aefd547","substitution_processed_id":"f08c8573"}]},{"id":"cc216d65-9274-4740-9d23-a9fa2fb72cfa","ingredientId":"e1f1a495-802d-495b-9146-262c06d559bf","text":"meat (seasoning)","signature":"taco seasoning mix => meat | context:seasoning","context":"seasoning","components":[{"item":"meat"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ff2ee9b9","ingredient_processed_id":"538ed060","substitution_original_id":"2aefd547","substitution_processed_id":"f08c8573"}]}];
    const sourceByID = [...new Set(tacoFragments.map(x=>x.ingredientId))].map((id,i)=>[
      id, tacoFragments.find(x=>x.ingredientId===id)!.text==="jar (general)"?"taco sauce":"taco seasoning mix", "other-taco-option-"+i
    ]);
    for (const [sourceId,source,valid] of sourceByID) {
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)",[sourceId,source]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,context) VALUES($1,$2,$3,'cooking')",[valid,sourceId,source==="taco sauce"?"Enchilada sauce":"Chili powder"]);
    }
    for (const f of tacoFragments) {
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
        [f.id,f.ingredientId,f.text,f.signature,f.context,JSON.stringify(f.components),JSON.stringify(f.provenance)]);
    }
    const ids = tacoFragments.map(f=>f.id);
    const read=async()=>(await client.query("SELECT * FROM substitutions WHERE id=ANY($1::text[]) ORDER BY id",[ids])).rows;
    const before=await read();
    assert.equal(before.length,6);
    for (const source of ["taco sauce","taco seasoning mix"]) {
      const results=await lookup(source), valid=sourceByID.filter(x=>x[1]===source).map(x=>x[2]);
      assert.equal(results.direct.length,1);
      assert.ok(valid.includes(results.direct[0].id));
      for (const params of [{ingredient:source,limit:"50"},{q:source,limit:"50"}]) {
        const response=await fetch(legacyUrl+"?"+new URLSearchParams(params));
        assert.equal(response.status,200);
        const data=await response.json() as {items:Row[]};
        assert.ok(!data.items.some(x=>ids.includes(x.id)));
      }
    }
    for(const term of ["jar","meat","ground turkey"]) assert.ok(!(await lookup(term)).related.some(x=>ids.includes(x.id)));
    const taco=(await lookup("taco seasoning mix")).ingredient;
    assert.equal(taco,"taco seasoning mix");
    for(const f of tacoFragments) {
      await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[f.id,JSON.stringify({action:"Independently reviewed preparation"})]);
      const related=(await lookup(f.components[0].item)).related;
      assert.ok(related.some(x=>x.id===f.id));
      await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[f.id]);
    }
    assert.deepEqual(await read(),before);
  }


  {
    const pinned = [{"id":"7ba164e9-729c-4b21-8473-087534f35fdb","ingredientId":"1551196b-2e98-4c1a-ab72-a4d78a447b8d","text":"jar (general)","signature":"dried navy bean => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"84720025","ingredient_processed_id":"d9ee7339","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},{"id":"0996fe82-1a92-4f32-baa2-62f8828a5290","ingredientId":"127da04d-8965-4adf-b217-d2c2120f7500","text":"garlic powder (general)","signature":"trout => garlic powder | context:general","context":"general","components":[{"item":"garlic powder"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3fe21b06","ingredient_processed_id":"d1cbab17","substitution_original_id":"c4973ff6","substitution_processed_id":"9c32c00e"}]},{"id":"f135999e-5591-4e4c-a9a8-a86e21bf5361","ingredientId":"3af54328-768e-4910-9406-f17da98f0783","text":"garlic powder (general)","signature":"trout => garlic powder | context:general","context":"general","components":[{"item":"garlic powder"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3fe21b06","ingredient_processed_id":"d1cbab17","substitution_original_id":"c4973ff6","substitution_processed_id":"9c32c00e"}]},{"id":"780eda8b-8d31-4f91-9308-0a17edafbc55","ingredientId":"0ff53b66-b0fc-4d8f-975d-4722a3509179","text":"paraffin wax (baking)","signature":"vegetable shortening => paraffin wax | context:baking","context":"baking","components":[{"item":"paraffin wax"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ca354395","ingredient_processed_id":"09298f5a","substitution_original_id":"8b299dd2","substitution_processed_id":"852199b8"}]},{"id":"b42aedfb-b131-4b75-a292-8cd16b6d2eb5","ingredientId":"0ff53b66-b0fc-4d8f-975d-4722a3509179","text":"cookie (baking)","signature":"vegetable shortening => cookie | context:baking","context":"baking","components":[{"item":"cookie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ca354395","ingredient_processed_id":"09298f5a","substitution_original_id":"bb19691e","substitution_processed_id":"ba97095a"}]},{"id":"24c4f8e7-1deb-4c53-9ba0-ae8bb46fb9c9","ingredientId":"3a235cab-fdb8-4db9-88c3-57f804eeaee4","text":"paraffin wax (baking)","signature":"vegetable shortening => paraffin wax | context:baking","context":"baking","components":[{"item":"paraffin wax"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ca354395","ingredient_processed_id":"09298f5a","substitution_original_id":"8b299dd2","substitution_processed_id":"852199b8"}]},{"id":"54dc4782-1e30-4e01-971c-486317bd9f44","ingredientId":"3a235cab-fdb8-4db9-88c3-57f804eeaee4","text":"cookie (baking)","signature":"vegetable shortening => cookie | context:baking","context":"baking","components":[{"item":"cookie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ca354395","ingredient_processed_id":"09298f5a","substitution_original_id":"bb19691e","substitution_processed_id":"ba97095a"}]},{"id":"919ae892-a2e3-4b74-b018-51b8adde97f9","ingredientId":"b07bdd0a-d554-41d7-a143-437a6fe7ad39","text":"jar (general)","signature":"white kidney bean => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"fe1fda16","ingredient_processed_id":"1d8676a4","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},{"id":"b9c4b9b9-a7cb-4548-9cd1-3838b64dd527","ingredientId":"f01912c2-3017-49bb-90d5-5392eb30710c","text":"jar (general)","signature":"white kidney bean => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"fe1fda16","ingredient_processed_id":"1d8676a4","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}];
    const sourceNames: Record<string,string> = {"1551196b-2e98-4c1a-ab72-a4d78a447b8d":"dried navy bean","127da04d-8965-4adf-b217-d2c2120f7500":"trout","3af54328-768e-4910-9406-f17da98f0783":"trout","0ff53b66-b0fc-4d8f-975d-4722a3509179":"vegetable shortening","3a235cab-fdb8-4db9-88c3-57f804eeaee4":"vegetable shortening","b07bdd0a-d554-41d7-a143-437a6fe7ad39":"white kidney bean","f01912c2-3017-49bb-90d5-5392eb30710c":"white kidney bean"};
    const other: Record<string,string> = {"vegetable shortening":"Lard","dried navy bean":"Cannellini beans","white kidney bean":"Great Northern beans","trout":"Salmon"};
    const valid: Record<string,string[]> = {};
    for (const [i,[sourceId,source]] of Object.entries(sourceNames).entries()) {
      const id = "pinned-other-kind-" + i;
      (valid[source] ??= []).push(id);
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)",[sourceId,source]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,context) VALUES($1,$2,$3,'cooking')",[id,sourceId,other[source]]);
    }
    for (const f of pinned) {
      await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
        [f.id,f.ingredientId,f.text,f.signature,f.context,JSON.stringify(f.components),JSON.stringify(f.provenance)]);
    }
    const ids=pinned.map(f=>f.id);
    const exactRows=async()=>(await client.query("SELECT * FROM substitutions WHERE id=ANY($1::text[]) ORDER BY id",[ids])).rows;
    const before=await exactRows();
    assert.equal(before.length,9);
    for (const [source,controls] of Object.entries(valid)){
      const page=await lookup(source);
      assert.equal(page.ingredient,source);
      assert.equal(page.direct.length,1);
      assert.ok(controls.includes(page.direct[0].id));
      for (const params of [{ingredient:source,limit:"50"},{q:source,limit:"50"}]){
        const old=await fetch(legacyUrl+"?"+new URLSearchParams(params));
        assert.equal(old.status,200);
        const actual=await old.json() as {items:Row[]};
        assert.ok(!actual.items.some(x=>ids.includes(x.id)));
        assert.ok(actual.items.some(x=>controls.includes(x.id)));
      }
    }
    for(const t of new Set(pinned.map(x=>x.components[0].item))) assert.ok(!(await lookup(t)).related.some(x=>ids.includes(x.id)));
    for(const f of pinned){
      await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[f.id,JSON.stringify({action:"Independent author content control"})]);
      assert.ok((await lookup(f.components[0].item)).related.some(x=>x.id===f.id));
      await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[f.id]);
    }
    assert.deepEqual(await exactRows(),before);
  }

  const shark = await lookup("shark");
  assert.deepEqual(shark.direct.map((row) => row.id), ["shark-existing"]);
  assert.ok(!shark.related.some((row) => row.id === "61263859-0bc4-4d15-aa27-368a62a31e85"));
  const hijiki = await lookup("hijiki");
  assert.deepEqual(hijiki.direct.map((row) => row.id), ["hijiki-existing"]);
  assert.ok(!hijiki.related.some((row) => row.id === "10630549-5215-44fe-9ed2-d690ca2cb757" ||
    row.id === "a40af2f6-931e-41a8-88b4-c633cb0847b7"));
  assert.deepEqual((await lookup("dried scallops")).direct, [], "only the exact reviewed plural can fall back");
  await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES ('exact-scallops', 'scallops')");
  await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES ('exact-scallops-direct', 'exact-scallops', 'An independently labeled swap')");
  assert.deepEqual((await lookup("scallops")).direct.map((row) => row.id), ["exact-scallops-direct"]);
  const hiddenRows = await client.query("SELECT count(*)::int AS count FROM substitutions WHERE id IN ($1, $2, $3)", [
    "61263859-0bc4-4d15-aa27-368a62a31e85", "10630549-5215-44fe-9ed2-d690ca2cb757", "a40af2f6-931e-41a8-88b4-c633cb0847b7",
  ]);
  assert.equal(hiddenRows.rows[0].count, 3, "no records should be deleted");

  // The expanded editorial list covers every observed unqualified target row,
  // including distinct source IDs for two swordfish and two tuna copies.
  // Exact spelling fallbacks must not override a catalog owner, including under a diet filter.
  {
    const pairs = [
      ["low-fat crème fraîche", "low fat creme fraiche"],
      ["crimini mushroom", "cremini mushroom"],
      ["castor sugar", "caster sugar"],
      ["golden castor sugar", "golden caster sugar"],
      ["poblano chili", "poblano chile"],
      ["jalapeño chile", "jalapeno chile"],
      ["thai chilli", "thai chile"],
      ["dried ancho chili powder", "dried ancho chile powder"],
      ["white crème de cacao", "white creme de cacao"],
      ["dark crème de cacao", "dark creme de cacao"],
      ["white crème de menthe", "white creme de menthe"],
      ["triple creme cheese", "triple crème cheese"],
      ["ground chipotle chili pepper", "ground chipotle chile pepper"],
      ["toasted sesame seeds", "toasted sesame seed"],
      ["dried garbanzo beans", "dried garbanzo bean"],
    ] as const;
    const seed = async (id: string, name: string, tag: string) => {
      await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES ($1, $2)", [id, name]);
      await client.query("INSERT INTO substitutions(id, ingredient_id, text, diet_tags) VALUES ($1, $1, $2, $3::jsonb)",
        [id, id + " swap", JSON.stringify([tag])]);
    };
    const ids = [];
    for (const [i, [source, target]] of pairs.entries()) {
      const targetId = "literal-form-target-" + i;
      await seed(targetId, target, "vegan");
      ids.push(targetId);
      assert.deepEqual((await lookup(source)).direct.map(r => r.id), [targetId], source);
      assert.deepEqual((await lookup(source, "vegan")).direct.map(r => r.id), [targetId], source);
      assert.deepEqual((await lookup(source, "dairy-free")).direct, [], source);
      assert.deepEqual((await lookup(source)).direct, (await lookup(target)).direct, source);
    }
    for (const q of ["raw sesame seeds", "fresh garbanzo beans", "high fat crème fraîche", "red jalapeño chile",
      "white cocoa powder", "baby bella mushrooms", "chilli paste", "poblano peppers"]) {
      assert.deepEqual((await lookup(q)).direct, [], q);
    }
    for (const [i, [source]] of pairs.entries()) {
      const exactId = "literal-form-exact-" + i;
      await seed(exactId, source, "vegetarian");
      ids.push(exactId);
      assert.deepEqual((await lookup(source)).direct.map(r => r.id), [exactId], source);
      assert.deepEqual((await lookup(source, "vegan")).direct, [], source);
      assert.deepEqual((await lookup(source, "vegetarian")).direct.map(r => r.id), [exactId], source);
    }
    await client.query("DELETE FROM substitutions WHERE ingredient_id = ANY($1::text[])", [ids]);
    await client.query("DELETE FROM substitution_ingredients WHERE id = ANY($1::text[])", [ids]);
  }

  const otherReviewedSeafoodRows = [
    ["amberjack", "4caffa54-57d8-4b3e-aab5-5f8a52114380", "shark"],
    ["bay scallop", "e678d40c-c443-4d66-9163-0be1c26d218f", "shark (general)"],
    ["bonita", "95c9d7a9-0e07-49be-a02d-4a48f56fd29b", "shark (general)"],
    ["calico scallop", "b3a13af6-b2af-4399-a5e2-eb629e6c0d29", "shark (general)"],
    ["cobia", "089b4bad-b486-4414-ab2d-d07d21a3d6df", "shark (general)"],
    ["dogfish", "45dc9415-9dcb-452a-872f-d8cce0868de4", "shark (general)"],
    ["mahi mahi", "6aae8edb-b5da-4a14-ac67-4ce66a34dce9", "shark (general)"],
    ["monkfish", "448773f2-a310-4e0b-8038-ea72fa3ee125", "shark (general)"],
    ["sea scallop", "136f90c8-8b6d-4aeb-a1f8-bdc24733daaf", "shark (general)"],
    ["skate", "edf6ebc2-d1f5-49a7-99f6-40f18d10b56b", "shark (general)"],
    ["swordfish", "50b53688-e561-44d5-b5fb-0e62abd7ce0f", "shark (general)"],
    ["swordfish", "77ec064d-eb34-4e0f-96eb-befc04f9bd40", "shark (general)"],
    ["tuna", "2171799a-010b-46e0-ae60-6db3312d01da", "shark (general)"],
    ["tuna", "5caf92e6-3691-4a64-be3b-7d15eb52de69", "shark (general)"],
  ];
  for (const [index, [ingredient, hiddenId, display]] of otherReviewedSeafoodRows.entries()) {
    const sourceId = "reviewed-seafood-" + index;
    await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES ($1, $2)", [sourceId, ingredient]);
    await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES ($1, $2, $3), ($4, $2, $5)",
      [hiddenId, sourceId, display, "reviewed-ordinary-" + index, "separate recipe option " + index]);
  }
  for (const [index, [ingredient, hiddenId]] of otherReviewedSeafoodRows.entries()) {
    const cook = await lookup(ingredient);
    assert.ok(cook.direct.some((row) => row.id === "reviewed-ordinary-" + index), ingredient);
    assert.ok(!cook.direct.some((row) => row.id === hiddenId), ingredient);
    const params = new URLSearchParams({ q: ingredient, limit: "100" });
    const legacy = await (await fetch(legacyUrl + "?" + params)).json() as { items: Row[] };
    assert.ok(!legacy.items.some((row) => row.id === hiddenId), ingredient + " legacy");
  }
  const expandedHidden = await client.query("SELECT count(*)::int AS count FROM substitutions WHERE id = ANY($1::text[])", [
    otherReviewedSeafoodRows.map(([, id]) => id),
  ]);
  assert.equal(expandedHidden.rows[0].count, 14, "expanded visibility hold preserves every stored legacy row");

  const preparationCases = [
    ["hazelnut", "7f2bf818-059d-446f-b4d2-fad148660c11", "beechnut", "almond"],
    ["sour cherry", "fd37135c-3ed0-4e5a-a37a-78bb4cbe829c", "chokecherry", "tart cherry juice"],
    ["orange extract", "a7748863-ac2f-423e-8e0b-424c69c1b722", "essential oil", "orange zest"],
  ];
  for (const [source, heldId, target, ordinary] of preparationCases) {
    const sourceKey = "prep-source-" + target;
    const reverseKey = "prep-source-" + ordinary;
    const targetKey = "prep-target-" + target;
    await client.query(
      "INSERT INTO substitution_ingredients (id, ingredient) VALUES ($1, $2), ($3, $4), ($5, $6)",
      [sourceKey, source, targetKey, target, reverseKey, ordinary]
    );
    const ordinaryId = "prep-control-" + target;
    const sourceOwnId = "prep-own-" + target;
    const reverseId = "prep-other-" + target;
    await client.query(`
      INSERT INTO substitutions (id, ingredient_id, text, ratio)
      VALUES ($1, $2, $3, ''), ($4, $2, $5, '1:1'),
        ($6, $7, $5, '1:1'), ($8, $9, $10, '1:1')
    `, [heldId, sourceKey, target + " (general)", ordinaryId, ordinary,
      sourceOwnId, targetKey, reverseId, reverseKey, "scoped food containing " + target]);
    const normal = await lookup(source);
    assert.deepEqual(normal.direct.map(row => row.id), [ordinaryId], source);
    const ingredient = await lookup(target);
    assert.deepEqual(ingredient.direct.map(row => row.id), [sourceOwnId], target);
    assert.ok(ingredient.related.some(row => row.id === reverseId), "unrelated direction with identical food text stays visible");
    assert.ok(!ingredient.related.some(row => row.id === heldId), "bare row cannot leak as a related match");
    for (const query of [{ q: source }, { ingredient: source }, { q: source, ingredient: source }]) {
      const params = new URLSearchParams({ limit: "100" });
      for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, value);
      const legacy = await (await fetch(legacyUrl + "?" + params)).json() as { total: number; items: Row[] };
      assert.equal(legacy.total, 1, source);
      assert.deepEqual(legacy.items.map(row => row.id), [ordinaryId], source);
    }
    const namedTarget = await (await fetch(legacyUrl + "?" + new URLSearchParams({ q: target }))).json() as { items: Row[] };
    assert.ok(namedTarget.items.some(row => row.id === reverseId), "legacy kept a different row with the same ingredient term");
    assert.ok(!namedTarget.items.some(row => row.id === heldId));
    const physical = await client.query("SELECT ratio FROM substitutions WHERE id = $1", [heldId]);
    assert.deepEqual(physical.rows, [{ ratio: "" }]);
  }
  const reviewedKernelRows = [
    ["almond extract", [["1eb841a6-0fc0-4ccb-947f-991cc6f1939f", "bitter almond (general)"]]],
    ["bitter almond", [["76f8344b-b761-403d-8d51-7769c1b00e00", "chinese almond (general)"]]],
    ["apricot kernel", [
      ["d1829df3-b4e7-478b-9dab-d61a147a67bd", "Homemade Blanched Apricot Kernels"],
      ["865a09b0-3311-4671-8a45-d5b4e5262d78", "blanched or roasted bitter almonds"],
    ]],
    ["mahlab", [["17b01595-7921-4b47-b2e6-2878a0e85c16", "chinese almond ground (general)"]]],
  ] as const;
  const kernelHeldIds = new Set<string>();
  for (const [index, [source, rows]] of reviewedKernelRows.entries()) {
    const sourceId = index === 0 ? "a" : "reviewed-kernel-" + index;
    const controlId = "reviewed-kernel-control-" + index;
    if (index !== 0) await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES ($1, $2)", [sourceId, source]);
    await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES ($1, $2, 'almond extract')", [controlId, sourceId]);
    for (const [id, display] of rows) {
      kernelHeldIds.add(id);
      await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES ($1, $2, $3)", [id, sourceId, display]);
    }
    const direct = await lookup(source);
    const expected = index === 0 ? [controlId, "a1"] : [controlId];
    assert.deepEqual(direct.direct.map(row => row.id).sort(), expected.sort(), source);
    const legacy = await (await fetch(legacyUrl + "?" + new URLSearchParams({ ingredient: source }))).json() as { total: number; items: Row[] };
    assert.equal(legacy.total, expected.length, source);
    assert.deepEqual(legacy.items.map(row => row.id).sort(), expected, source);
  }
  for (const search of ["bitter almond", "apricot kernel", "chinese almond"]) {
    const cook = await lookup(search);
    assert.ok([...cook.direct, ...cook.related].every(row => !kernelHeldIds.has(row.id)), search);
    const legacy = await (await fetch(legacyUrl + "?" + new URLSearchParams({ q: search, limit: "100" }))).json() as { items: Row[] };
    assert.ok(legacy.items.every(row => !kernelHeldIds.has(row.id)), search);
  }
  const kernelPhysical = await client.query("SELECT count(*)::int AS count FROM substitutions WHERE id = ANY($1::text[])", [[...kernelHeldIds]]);
  assert.equal(kernelPhysical.rows[0].count, 5, "visibility hold preserves reviewed rows");


  // Dessert-output and unspecified-extract fragments must never hide named or edited swaps.
  {
    const rows: Array<{ id: string; ingredientId: string; owner: string; text: string;
      signature: string; context: string; components: unknown; provenance: unknown }> = [
      {"owner":"chocolate syrup","id":"9ebf9d6d-288c-4e8b-a3f6-8073f401d5e4","ingredientId":"19c9a72f-bca5-4e97-8b40-9e904bdfad50","text":"extract (general)","context":"general","signature":"chocolate syrup => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"16f00e2d","ingredient_processed_id":"7e9d5672","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"extra virgin olive oil","id":"e6845975-7dda-4ddd-a3da-06e71783afa0","ingredientId":"464452de-ab06-41be-983e-90ec12b28262","text":"extract (general)","context":"general","signature":"extra virgin olive oil => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"d50dde66","ingredient_processed_id":"2722bb7d","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"fresh lemon juice","id":"5ec32bda-613a-485e-a9cb-2373cb597356","ingredientId":"8fc853fd-339d-46b2-a496-ff113e724244","text":"extract (general)","context":"general","signature":"fresh lemon juice => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"95cb8ec4","ingredient_processed_id":"0b7a0d05","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"fresh lemon rind","id":"bed4627a-23b6-4b51-a97f-c2c6fb7e33f8","ingredientId":"a7295ce3-8f59-426e-a49b-09b077aa2b6d","text":"extract (general)","context":"general","signature":"fresh lemon rind => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a7bc0b33","ingredient_processed_id":"61d328ae","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"maple flavoring","id":"7d43f3b3-ad4f-49b7-aefd-038e5cb17516","ingredientId":"9dd04e76-609c-4080-ad70-5037674e9149","text":"extract (general)","context":"general","signature":"maple flavoring => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5212f736","ingredient_processed_id":"00ca70cf","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"of fresh mint","id":"d6da74b9-0dab-44c6-bc9a-12fb75bab74f","ingredientId":"775f8541-b9fc-463c-8123-500b61f30ae0","text":"extract (seasoning)","context":"seasoning","signature":"of fresh mint => extract | context:seasoning","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"80258d7c","ingredient_processed_id":"8f0ce922","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"vanilla","id":"27b76902-f54e-45bf-8f1b-bd411285e779","ingredientId":"e2c79521-9fa7-413e-9d19-732cfcfe0102","text":"extract (general)","context":"general","signature":"vanilla => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"20baa976","ingredient_processed_id":"231dd675","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"vanilla","id":"7c9a64d3-ac25-41a5-bd90-fa6aae6bce9f","ingredientId":"82dd72f5-9a9f-4947-b91d-8ae13b53fc97","text":"extract (general)","context":"general","signature":"vanilla => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"20baa976","ingredient_processed_id":"231dd675","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"vanilla flavored syrup","id":"47f093b8-da0c-4120-93b0-d000e8789bfd","ingredientId":"6efcb9b2-5266-4901-8b29-6f60074fd27a","text":"extract (general)","context":"general","signature":"vanilla flavored syrup => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"408a3245","ingredient_processed_id":"6330438e","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"vanilla flavored syrup","id":"ebda9779-14e2-4562-8713-a0d640d98f58","ingredientId":"c4716fc2-b486-4548-9e73-5b58afff37aa","text":"extract (general)","context":"general","signature":"vanilla flavored syrup => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"408a3245","ingredient_processed_id":"6330438e","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"vanilla sugar","id":"e119c5e8-250e-4d34-8811-b1609d3fa9b2","ingredientId":"2dec20b8-58c8-42e8-833a-c59eba0813cc","text":"extract (general)","context":"general","signature":"vanilla sugar => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"02123dad","ingredient_processed_id":"7308387a","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"vanilla sugar","id":"fec1757f-d5c2-4708-b15e-7d305798ab4e","ingredientId":"c35ed167-b14c-45e4-a43e-bc56c7996cc1","text":"extract (general)","context":"general","signature":"vanilla sugar => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"02123dad","ingredient_processed_id":"7308387a","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"banana","id":"124abc15-b728-4f20-8863-223a6acaeaf8","ingredientId":"680bdd9e-f2e5-4d3c-996a-ed68bee72dac","text":"banana bread (general)","context":"general","signature":"banana => banana bread | context:general","components":[{"item":"banana bread"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"910f2bc7","ingredient_processed_id":"018de5bd","substitution_original_id":"fc4baa18","substitution_processed_id":"ec8625a1"}]},
      {"owner":"strawberry","id":"428eb024-ce55-49bf-ac66-97cf3e2dc270","ingredientId":"7518a8fc-b493-4458-8918-00f11dd0bb92","text":"banana bread (general)","context":"general","signature":"strawberry => banana bread | context:general","components":[{"item":"banana bread"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"83aef3b3","ingredient_processed_id":"9113d6a0","substitution_original_id":"fc4baa18","substitution_processed_id":"ec8625a1"}]},
      {"owner":"baileys irish cream","id":"cfbb6272-6675-4360-9825-6b8444e40737","ingredientId":"a4901457-4bed-4eb1-b315-52936b5b600a","text":"bread pudding (dairy)","context":"dairy","signature":"baileys irish cream => bread pudding | context:dairy","components":[{"item":"bread pudding"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e1ab1ba6","ingredient_processed_id":"89d961ac","substitution_original_id":"96fd7c3a","substitution_processed_id":"ba5fe318"}]},
      {"owner":"milk chocolate chip","id":"007653c5-e768-4876-a135-c83802d0f285","ingredientId":"fe61d28c-8072-42b7-93b1-fef7df07961a","text":"bread pudding (dairy)","context":"dairy","signature":"milk chocolate chip => bread pudding | context:dairy","components":[{"item":"bread pudding"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"90dbf242","ingredient_processed_id":"d937ce13","substitution_original_id":"96fd7c3a","substitution_processed_id":"ba5fe318"}]},
      {"owner":"sugar","id":"010379c7-037e-4c3d-8cb3-5e40856cf6e2","ingredientId":"b4e24d35-d439-4c3a-ad6d-86a14f16114c","text":"bread pudding (general)","context":"general","signature":"sugar => bread pudding | context:general","components":[{"item":"bread pudding"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b114aa9f","ingredient_processed_id":"1c8db4ed","substitution_original_id":"96fd7c3a","substitution_processed_id":"ba5fe318"}]},
      {"owner":"creamy peanut butter","id":"8d70be27-f3c5-47f3-9b99-ba3bb3ba7bdc","ingredientId":"e817b516-f1fc-4b22-8053-32b8b690fa70","text":"brownie (dairy)","context":"dairy","signature":"creamy peanut butter => brownie | context:dairy","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"6eb925bb","ingredient_processed_id":"30ddd067","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"Egg","id":"2d74c8ce-60bf-46e8-abb8-55a662d59895","ingredientId":"a793d90f-5cba-4d13-a771-479c4a541572","text":"brownie (general)","context":"general","signature":"egg => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"524d516f","ingredient_processed_id":"2dbf409b","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"graham cracker crumb","id":"ad910d0f-3443-47dc-b36a-8d4cf2ef9bb6","ingredientId":"8ba90c01-fb25-40f2-8408-e8553a2c42d4","text":"brownie (baking)","context":"baking","signature":"graham cracker crumb => brownie | context:baking","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f9bd1686","ingredient_processed_id":"5ae8fb03","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"granulated sugar","id":"3f8c7939-fbb6-4001-a312-891fcd4858d1","ingredientId":"3d3f65d5-fc07-40f9-8df0-ddce66578fd1","text":"brownie (general)","context":"general","signature":"granulated sugar => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2beb2706","ingredient_processed_id":"d468df24","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"nut","id":"041aab3d-9e54-4eb9-80cf-7913cfa59490","ingredientId":"ebc17a65-29d2-4690-bc76-fc830765953a","text":"brownie (general)","context":"general","signature":"nut => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0a141496","ingredient_processed_id":"2c412a1f","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"oil","id":"e77ce380-b419-4c4e-b99e-20dff25c230e","ingredientId":"eefe1f33-390f-43a5-92b7-06080d2136be","text":"brownie (general)","context":"general","signature":"oil => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"fa0d56d7","ingredient_processed_id":"9b804995","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"pumpkin puree","id":"0090edb2-9d9e-449e-bf94-0903e31a87a5","ingredientId":"c07e31f2-c687-457a-945f-61f7d8972fdc","text":"brownie (general)","context":"general","signature":"pumpkin puree => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"fa132eaa","ingredient_processed_id":"19570822","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"sugar","id":"b344eef1-45ad-4f20-9859-2e4c5e2d4565","ingredientId":"b4e24d35-d439-4c3a-ad6d-86a14f16114c","text":"brownie (general)","context":"general","signature":"sugar => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b114aa9f","ingredient_processed_id":"1c8db4ed","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"turbinado sugar","id":"12e5757e-b930-4210-b237-0dc2dcf4e644","ingredientId":"0e84ae79-eebd-4533-99ff-27b0b0c9edc5","text":"brownie (general)","context":"general","signature":"turbinado sugar => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f72b8161","ingredient_processed_id":"676474e0","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"turbinado sugar","id":"2716e823-d1d2-49e4-bcca-1146daeac86b","ingredientId":"6f356564-39be-4fe1-a599-bb29124da85b","text":"brownie (general)","context":"general","signature":"turbinado sugar => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f72b8161","ingredient_processed_id":"676474e0","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"walnut half","id":"895a69ac-afac-4144-8400-f77060b31eec","ingredientId":"caf29c45-ec90-4be4-94f3-be6290694d8c","text":"brownie (general)","context":"general","signature":"walnut half => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4962b6be","ingredient_processed_id":"78f33f97","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"walnut half","id":"b009deba-45c1-43ba-a520-abe0897656e5","ingredientId":"3ce8d296-5279-483d-8f8b-8c768b4facd6","text":"brownie (general)","context":"general","signature":"walnut half => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4962b6be","ingredient_processed_id":"78f33f97","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"White sugar","id":"ee7540dd-a4a3-4ff2-8589-f693301053a6","ingredientId":"296cc645-9e5b-458d-9571-4414afe80475","text":"brownie (general)","context":"general","signature":"white sugar => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7a18192c","ingredient_processed_id":"a73a24db","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"dried fig","id":"0d439f32-c7ea-4992-bfb8-35947a0462a8","ingredientId":"062d737c-0447-405d-a79b-3bfb15775621","text":"pumpkin pie (general)","context":"general","signature":"dried fig => pumpkin pie | context:general","components":[{"item":"pumpkin pie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"bbacf8bf","ingredient_processed_id":"c6f694a1","substitution_original_id":"ffa500bf","substitution_processed_id":"c9afcacc"}]},
      {"owner":"ground cinnamon","id":"3d693dec-8520-4458-a4ab-fcdece7ed7e1","ingredientId":"4e2f2e5e-5c8a-41d3-b373-b7517b85e361","text":"pumpkin pie (seasoning)","context":"seasoning","signature":"ground cinnamon => pumpkin pie | context:seasoning","components":[{"item":"pumpkin pie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"43b5e1e6","ingredient_processed_id":"f857e7d4","substitution_original_id":"ffa500bf","substitution_processed_id":"c9afcacc"}]},
      {"owner":"pumpkin","id":"8dbed81d-b8da-4f46-bf1b-d26099305701","ingredientId":"eff205de-8bcd-4556-a892-c15a318141d4","text":"pumpkin pie (general)","context":"general","signature":"pumpkin => pumpkin pie | context:general","components":[{"item":"pumpkin pie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b524da8c","ingredient_processed_id":"f76c54e5","substitution_original_id":"ffa500bf","substitution_processed_id":"c9afcacc"}]},
      {"owner":"flavoring oil","id":"66ba398d-ec55-48ec-b62d-f3479e237f5b","ingredientId":"d115c4ef-e6f0-4141-a499-0de5f3a9b42b","text":"extract (general)","context":"general","signature":"flavoring oil => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":null,"ingredient_processed_id":"62855ea4","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"fruit liqueur","id":"3458235c-9648-414b-ab8c-b4164893539e","ingredientId":"cf1cb38d-66c5-49ba-8705-1ad3c62e7e7b","text":"extract (general)","context":"general","signature":"fruit liqueur => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f86d6f90","ingredient_processed_id":"bbb9744b","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"sugar","id":"60856df7-f7fb-402b-93c5-64d1afe66678","ingredientId":"b4e24d35-d439-4c3a-ad6d-86a14f16114c","text":"extract (general)","context":"general","signature":"sugar => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b114aa9f","ingredient_processed_id":"1c8db4ed","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
      {"owner":"chocolate syrup","id":"named-control-0","ingredientId":"19c9a72f-bca5-4e97-8b40-9e904bdfad50","text":"chocolate extract (general)","context":"general","signature":"chocolate extract (general)","components":[{"item":"chocolate extract"}],"provenance":[]},
      {"owner":"fresh lemon juice","id":"named-control-1","ingredientId":"8fc853fd-339d-46b2-a496-ff113e724244","text":"lemon extract (general)","context":"general","signature":"lemon extract (general)","components":[{"item":"lemon extract"}],"provenance":[]},
      {"owner":"fresh lemon rind","id":"named-control-2","ingredientId":"a7295ce3-8f59-426e-a49b-09b077aa2b6d","text":"lemon extract (general)","context":"general","signature":"lemon extract (general)","components":[{"item":"lemon extract"}],"provenance":[]},
      {"owner":"maple flavoring","id":"named-control-3","ingredientId":"9dd04e76-609c-4080-ad70-5037674e9149","text":"vanilla extract (general)","context":"general","signature":"vanilla extract (general)","components":[{"item":"vanilla extract"}],"provenance":[]},
      {"owner":"of fresh mint","id":"named-control-4","ingredientId":"775f8541-b9fc-463c-8123-500b61f30ae0","text":"peppermint extract (seasoning)","context":"general","signature":"peppermint extract (seasoning)","components":[{"item":"peppermint extract"}],"provenance":[]},
      {"owner":"vanilla","id":"named-control-5","ingredientId":"82dd72f5-9a9f-4947-b91d-8ae13b53fc97","text":"almond extract (general)","context":"general","signature":"almond extract (general)","components":[{"item":"almond extract"}],"provenance":[]},
      {"owner":"vanilla","id":"named-control-6","ingredientId":"82dd72f5-9a9f-4947-b91d-8ae13b53fc97","text":"banana extract (general)","context":"general","signature":"banana extract (general)","components":[{"item":"banana extract"}],"provenance":[]},
      {"owner":"vanilla","id":"named-control-7","ingredientId":"82dd72f5-9a9f-4947-b91d-8ae13b53fc97","text":"cherry extract (general)","context":"general","signature":"cherry extract (general)","components":[{"item":"cherry extract"}],"provenance":[]},
      {"owner":"vanilla","id":"named-control-8","ingredientId":"82dd72f5-9a9f-4947-b91d-8ae13b53fc97","text":"chocolate extract (general)","context":"general","signature":"chocolate extract (general)","components":[{"item":"chocolate extract"}],"provenance":[]},
      {"owner":"vanilla","id":"named-control-9","ingredientId":"82dd72f5-9a9f-4947-b91d-8ae13b53fc97","text":"coconut extract (general)","context":"general","signature":"coconut extract (general)","components":[{"item":"coconut extract"}],"provenance":[]},
      {"owner":"vanilla","id":"named-control-10","ingredientId":"82dd72f5-9a9f-4947-b91d-8ae13b53fc97","text":"hazelnut extract (general)","context":"general","signature":"hazelnut extract (general)","components":[{"item":"hazelnut extract"}],"provenance":[]},
      {"owner":"vanilla sugar","id":"named-control-11","ingredientId":"c35ed167-b14c-45e4-a43e-bc56c7996cc1","text":"vanilla extract (general)","context":"general","signature":"vanilla extract (general)","components":[{"item":"vanilla extract"}],"provenance":[]},
      {"owner":"spice cake mix","id":"29e25f96-d6f7-4ae7-9f51-63ecd9bf0c96","ingredientId":"60f6a7db-0796-4453-b91a-dd29733500ae","text":"banana bread (seasoning)","context":"seasoning","signature":"spice cake mix => banana bread | context:seasoning","components":[{"item":"banana bread"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"73a85bff","ingredient_processed_id":"86be50db","substitution_original_id":"fc4baa18","substitution_processed_id":"ec8625a1"}]},
      {"owner":"butter","id":"30d63433-5dfb-4f0f-ba70-cfa8a6f6b8a8","ingredientId":"1b68c2bc-136a-420c-8508-ffec2b6bfe4a","text":"brownie (dairy)","context":"dairy","signature":"butter => brownie | context:dairy","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"db14d15e","ingredient_processed_id":"9ccbc9bf","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"refrigerated chocolate chip cookie dough","id":"c8798823-883f-4b3a-bba8-98322a75ed84","ingredientId":"b7ed2b1f-978f-45a1-b50f-5d45c08805d8","text":"brownie (general)","context":"general","signature":"refrigerated chocolate chip cookie dough => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"20ea6bb8","ingredient_processed_id":"9b9bc099","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
      {"owner":"Brown sugar","id":"6253847e-58fa-489f-b8e6-d9bdd47d7a67","ingredientId":"a6346cfb-4ff6-4928-9a2a-ea84f3b83128","text":"pumpkin pie (general)","context":"general","signature":"brown sugar => pumpkin pie | context:general","components":[{"item":"pumpkin pie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"55de7a3b","ingredient_processed_id":"311c11c0","substitution_original_id":"ffa500bf","substitution_processed_id":"c9afcacc"}]},
      {"owner":"sugar","id":"884f4451-326a-4a10-bf0a-915a0d2fabe7","ingredientId":"b4e24d35-d439-4c3a-ad6d-86a14f16114c","text":"pumpkin pie (general)","context":"general","signature":"sugar => pumpkin pie | context:general","components":[{"item":"pumpkin pie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b114aa9f","ingredient_processed_id":"1c8db4ed","substitution_original_id":"ffa500bf","substitution_processed_id":"c9afcacc"}]},
    ];
    const guarded = new Set(rows.slice(0, 33).map(row => row.id));
    const testIds = rows.map(row => row.id);
    const ingredientIds = [...new Set(rows.map(row => row.ingredientId))];
    for (const row of rows) {
      await client.query("INSERT INTO substitution_ingredients (id, ingredient) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [row.ingredientId, row.owner]);
      await client.query(`INSERT INTO substitutions (id, ingredient_id, text, signature, context, components, provenance, ratio)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, '')`,
        [row.id, row.ingredientId, row.text, row.signature, row.context,
          JSON.stringify(row.components), JSON.stringify(row.provenance)]);
    }
    const before = await client.query("SELECT * FROM substitutions WHERE id=ANY($1::text[]) ORDER BY id", [testIds]);
    for (const q of new Set(rows.map(row => row.owner))) {
      const response = await lookup(q);
      assert.ok(!response.direct.some(row => guarded.has(row.id)), q);
    }
    for (const row of rows.slice(33)) {
      assert.ok((await lookup(row.owner)).direct.some(r => r.id === row.id), row.owner + ": " + row.text);
    }
    for (const q of ["brownie", "banana bread", "bread pudding", "pumpkin pie", "extract"]) {
      assert.ok(!(await lookup(q)).related.some(row => guarded.has(row.id)), q);
    }
    for (const row of rows.slice(0, 33)) {
      await client.query("UPDATE substitutions SET ratio='Reviewed fixture ratio' WHERE id=$1", [row.id]);
      assert.ok((await lookup(row.owner)).direct.some(r => r.id === row.id), row.owner);
      await client.query("UPDATE substitutions SET ratio='' WHERE id=$1", [row.id]);
    }
    assert.deepEqual((await client.query("SELECT * FROM substitutions WHERE id=ANY($1::text[]) ORDER BY id", [testIds])).rows, before.rows);
    await client.query("DELETE FROM substitutions WHERE id=ANY($1::text[])", [testIds]);
    await client.query("DELETE FROM substitution_ingredients WHERE id=ANY($1::text[])", [ingredientIds]);
  }

  const reviewed = [
    ["f4bb5c2c-3cbd-49e2-b512-e2366a7c2ad0","37db30e1-d868-497c-8a3f-d64bd7877307","490614b8-17d4-46ac-8833-209d07122120","roquefort (general)","Roquefort","roquefort"],
    ["b0aaaf21-bf7a-42a5-a3f1-95c27051c517","ccbbdd04-30b7-4ac3-b58e-ef504b5ed907","490614b8-17d4-46ac-8833-209d07122120","fourme d ambert (general)","Fourme d'Ambert","fourme d ambert"],
    ["5c498ca5-5149-4a9c-bed8-5d72a2a665e3","e4ea2822-4032-41ac-9ca2-a87e4e6cfea6","490614b8-17d4-46ac-8833-209d07122120","maytag blue (general)","Maytag Blue","maytag blue"],
    ["a978bb77-dfa2-42a3-aa67-2e5ed61ae539","9443ed06-3ec4-488f-be08-fe75defddabc","62b30037-811e-4c3c-ad6f-62c0022f8eb9","pont l evêque (general)","Pont-l'Évêque","pont l evêque"],
    ["8964c2b0-15af-45a1-b0c8-c9ff94fbaecf","c40de6c5-2827-4f82-8389-69a03c2144bb","04dcb201-1b2e-46b8-9e58-72b725445d3f","abura age (general)","abura-age","abura age"],
  ];
  const lookups = [
    ["490614b8-17d4-46ac-8833-209d07122120", "bleu d auvergne", "bleu d’auvergne"],
    ["62b30037-811e-4c3c-ad6f-62c0022f8eb9", "carré de l est", "carré de l’est"],
    ["04dcb201-1b2e-46b8-9e58-72b725445d3f", "atsu age", "atsu-age"],
  ];
  for (const [id, term] of lookups) {
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [id,term]);
  }
  for (const [copy,keeper,source,raw,label,component] of reviewed) {
    await client.query(`
      INSERT INTO substitutions (id,ingredient_id,text,ratio,context,components,provenance)
        VALUES ($1,$3,$4,'','general',$6::jsonb,'[{"source":"substitution_pairs.json"}]'),
               ($2,$3,$5,'','', '[]','[]')
    `, [copy,keeper,source,raw,label,JSON.stringify([{ item: component }])]);
  }
  const control = "ats-home-independent";
  await client.query("INSERT INTO substitutions(id,ingredient_id,text,ratio,method) VALUES ($1,$2,$3,'8 oz',$4::jsonb)",
    [control,lookups[2][0],"Homemade Abura-age",JSON.stringify({action:"Use a separately prepared homemade form."})]);
  for (const [id, term, alias] of lookups) {
    const plain = await lookup(term), alternate = await lookup(alias);
    assert.equal(alternate.ingredient,term);
    assert.deepEqual(alternate.direct,plain.direct);
    if (term === "carré de l est") {
      assert.deepEqual((await lookup("carre de l'est")).direct, plain.direct);
      assert.deepEqual((await lookup("carre de l’est")).direct, plain.direct);
    }
    const targets = reviewed.filter(x=>x[2]===id);
    for (const [copy,keeper] of targets) {
      assert.ok(!plain.direct.some(row=>row.id===copy),copy);
      assert.ok(plain.direct.some(row=>row.id===keeper),keeper);
    }
    const params = new URLSearchParams({ ingredient:term, limit:"100" });
    const legacy = await (await fetch(legacyUrl+"?"+params)).json() as {items: Row[]};
    for (const [copy,keeper] of targets) {
      assert.ok(legacy.items.some(row=>row.id===copy),copy);
      assert.ok(legacy.items.some(row=>row.id===keeper),keeper);
    }
  }
  assert.ok((await lookup("atsu-age")).direct.some(row=>row.id===control));
  // The freshly integrated exact-source guard must also apply after the
  // first ranked page. A continuation cannot reintroduce imported shadows.
  const bleuSource = lookups[0][0];
  const bleuTerm = "bleu d’auvergne";
  await client.query(`
    INSERT INTO substitutions (id,ingredient_id,text,ratio,context)
    SELECT 'page-shadow-control-' || n, $1, 'Fixture measured ' || lpad(n::text,2,'0'), 'fixture only', 'cooking'
    FROM generate_series(1,26) n
  `, [bleuSource]);
  const initialBleu = await search(pageParams(bleuTerm));
  assert.equal(initialBleu.direct.length,24);
  const bleuContinuation = initialBleu.directPage?.nextCursor;
  assert.ok(bleuContinuation,"later canonical cards must remain reachable");
  const laterBleu = await search(pageParams(bleuTerm,bleuContinuation));
  const expectedBleu = reviewed.filter(value=>value[2]===bleuSource);
  assert.equal(laterBleu.directPage?.nextCursor,null);
  for (const [shadowId,keeperId] of expectedBleu) {
    assert.ok(laterBleu.direct.some(row=>row.id===keeperId),keeperId);
    assert.ok(!laterBleu.direct.some(row=>row.id===shadowId),shadowId);
  }
  assert.equal((await client.query("DELETE FROM substitutions WHERE id LIKE 'page-shadow-control-%'")).rowCount,26);

  const [copy,keeper] = reviewed[0];
  await client.query("UPDATE substitutions SET ratio='1 oz per 1 oz' WHERE id=$1",[keeper]);
  assert.equal((await lookup("bleu d'auvergne")).direct.find(row=>row.id===keeper)?.ratio,"1 oz per 1 oz");
  assert.ok(!(await lookup("bleu d'auvergne")).direct.some(row=>row.id===copy));
  await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[copy,JSON.stringify({action:"A separate preparation matters."})]);
  assert.ok((await lookup("bleu d'auvergne")).direct.some(row=>row.id===copy),"a copy that gained a distinct preparation stays visible");
  await client.query("UPDATE substitutions SET method='{}' WHERE id=$1",[copy]);
  await client.query("UPDATE substitutions SET variants='[\"separate keeper variant\"]' WHERE id=$1",[keeper]);
  assert.ok((await lookup("bleu d'auvergne")).direct.some(row=>row.id===copy),"keep the alternate if the keeper identity drifted");
  await client.query("DELETE FROM substitutions WHERE id=$1",[keeper]);
  assert.ok((await lookup("bleu d'auvergne")).direct.some(row=>row.id===copy),"keep the alternate if the keeper is missing");
  await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ('exact-atsu','atsu-age')");
  await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ('exact-atsu-swap','exact-atsu','Exact source option')");
  assert.deepEqual((await lookup("atsu-age")).direct.map(x=>x.id),["exact-atsu-swap"]);
  assert.ok((await lookup("atsu age")).direct.some(row=>row.id===control));
  assert.equal((await lookup("smoked atsu-age")).direct.length,0,"no qualifier folding");


  for (const [i, [input, owner, qualified]] of [
    ["lo mein", "lo mein noodle", "fried lo mein"],
    ["shanghai noodles", "shanghai noodle", "fresh shanghai noodles"],
    ["cellophane noodles", "cellophane noodle", "sweet potato cellophane noodles"],
    ["korean buckwheat noodles", "korean buckwheat noodle", "instant korean buckwheat noodles"],
    ["seaweed noodles", "seaweed noodle", "dried seaweed noodles"],
  ].entries()) {
    const ownerId = "reviewed-noodle-owner-" + i;
    const exactId = ownerId + "-exact";
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)", [ownerId, owner]);
    try {
      await client.query(
        "INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES($1,$2,'Tagged native fixture','[\"vegan\"]'),($3,$2,'Untagged native fixture','[]')",
        [ownerId + "-tagged", ownerId, ownerId + "-untagged"]);
      const canonical = await lookup(owner);
      assert.equal(canonical.ingredient, owner);
      assert.equal(canonical.direct.length, 2);
      assert.deepEqual((await lookup(input.toUpperCase().replace(" ", "  "))).direct, canonical.direct, input);
      assert.deepEqual((await lookup(input, "vegan")).direct.map(row => row.id), [ownerId + "-tagged"]);
      assert.deepEqual((await lookup(qualified)).direct, [], qualified);
      const legacy = await fetch(legacyUrl + "?" + new URLSearchParams({ingredient:input}));
      assert.equal(legacy.status, 200);
      assert.ok(!(await legacy.json() as {items:{id:string}[]}).items.some(row => row.id.startsWith(ownerId)));
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)", [exactId,input]);
      assert.deepEqual((await lookup(input)).direct, [], "Even an empty exact label wins");
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES($1,$2,'Exact fixture')", [exactId+"-swap",exactId]);
      assert.deepEqual((await lookup(input)).direct.map(row=>row.id), [exactId+"-swap"]);
    } finally {
      await client.query("DELETE FROM substitutions WHERE ingredient_id IN ($1,$2)", [ownerId,exactId]);
      await client.query("DELETE FROM substitution_ingredients WHERE id IN ($1,$2)", [ownerId,exactId]);
    }
  }

  {
    const rows = [{"id":"fcddddf9-3559-4740-b1f8-996a96ab33e3","text":"butter (dairy)","signature":"ramen noodle => butter | context:dairy","context":"dairy","components":[{"item":"butter"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"80db5759","ingredient_processed_id":"aab27561","substitution_original_id":"db14d15e","substitution_processed_id":"9ccbc9bf"}],"ingredientId":"ac6dd2bd-10d7-4acb-9958-7c4777755f64"},{"id":"bd3e5053-e673-48f9-a77c-dc4c0e5a0d3b","text":"flavoring (general)","signature":"ramen noodle => flavoring | context:general","context":"general","components":[{"item":"flavoring"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"80db5759","ingredient_processed_id":"aab27561","substitution_original_id":"ca48c045","substitution_processed_id":"5ca14674"}],"ingredientId":"ac6dd2bd-10d7-4acb-9958-7c4777755f64"},{"id":"cb05abe2-0292-4a48-b2ba-38b367d0d1c8","text":"flour (baking)","signature":"soba noodle => flour | context:baking","context":"baking","components":[{"item":"flour"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"1f621ba6","ingredient_processed_id":"781ec88e","substitution_original_id":"27450ef2","substitution_processed_id":"4cf0bf0f"}],"ingredientId":"4f8c130b-2f62-427f-8291-58eb6d212be1"}];
    const cases = [
      { ingredient: "ramen noodle", owner: rows[0].ingredientId, keep: "pretzel stick" },
      { ingredient: "soba noodle", owner: rows[2].ingredientId, keep: "linguine" },
    ];
    const others = "fixture-noodle-guard-other";
    const fixtureOwners = [...cases.map(x => x.owner), others];
    try {
      for (const { ingredient, owner, keep } of cases) {
        await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)", [owner,ingredient]);
        await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES($1,$2,$3)", [owner+"-kept",owner,keep]);
      }
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,'other fixture ingredient')", [others]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES($1,$2,'butter (dairy)')", [others+"-butter",others]);
      for (const row of rows) {
        await client.query(
          "INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
          [row.id,row.ingredientId,row.text,row.signature,row.context,JSON.stringify(row.components),JSON.stringify(row.provenance)]);
      }
      for (const { ingredient, owner } of cases) {
        assert.deepEqual((await lookup(ingredient)).direct.map(row=>row.id), [owner+"-kept"], ingredient);
        assert.deepEqual((await search(pageParams(ingredient))).direct.map(row=>row.id), [owner+"-kept"]);
        const legacy = await fetch(legacyUrl+"?"+new URLSearchParams({ingredient}));
        assert.equal(legacy.status,200);
        assert.deepEqual((await legacy.json() as {items: {id:string}[]}).items.map(row=>row.id),[owner+"-kept"]);
      }
      for (const row of rows) {
        const target = row.components[0].item;
        const reverse = await lookup(target);
        assert.ok(!reverse.related.some(card=>card.id===row.id),row.text);
        if (target==="butter") assert.ok(reverse.related.some(card=>card.id===others+"-butter"));
        assert.equal((await client.query("SELECT id FROM substitutions WHERE id=$1",[row.id])).rows.length,1);
        await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[row.id,JSON.stringify({action:"Subsequently authored fixture"})]);
        const ingredient = cases.find(c=>c.owner===row.ingredientId)!.ingredient;
        assert.ok((await lookup(ingredient)).direct.some(card=>card.id===row.id),"Author edits must defeat the import pin");
      }
    } finally {
      await client.query("DELETE FROM substitutions WHERE ingredient_id IN ($1,$2,$3)",fixtureOwners);
      await client.query("DELETE FROM substitution_ingredients WHERE id IN ($1,$2,$3)",fixtureOwners);
    }
  }

  {
    const rows = [{"id":"cb207baa-4727-456a-8415-6e7fc5a69aee","text":"chicken breast tender (general)","signature":"arborio rice => chicken breast tender | context:general","context":"general","components":[{"item":"chicken breast tender"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e5b5d16f","ingredient_processed_id":"a2a56d83","substitution_original_id":"046f5036","substitution_processed_id":"2e1472fb"}],"ingredientId":"f32cc39f-1fc5-4f2b-875b-4d56cb05262d"},{"id":"bf981cfa-fbbf-4041-9b97-56c4b79fb3b1","text":"saffron (general)","signature":"arborio rice => saffron | context:general","context":"general","components":[{"item":"saffron"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e5b5d16f","ingredient_processed_id":"a2a56d83","substitution_original_id":"5853fcce","substitution_processed_id":"dd9cb138"}],"ingredientId":"f32cc39f-1fc5-4f2b-875b-4d56cb05262d"}];
    const owner = rows[0].ingredientId;
    const otherOwner = "reviewed-arborio-neighbor";
    const fixtureOwners = [owner, otherOwner];
    try {
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,'arborio rice'),($2,'other risotto fixture')", fixtureOwners);
      await client.query(`
        INSERT INTO substitutions(id,ingredient_id,text) VALUES
          ('reviewed-arborio-grain',$1,'medium grain rice'),
          ('reviewed-arborio-barley',$1,'pearl barley'),
          ('reviewed-arborio-other-rice',$2,'saffron (general)')
      `, fixtureOwners);
      for (const row of rows) {
        await client.query(
          "INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
          [row.id,row.ingredientId,row.text,row.signature,row.context,JSON.stringify(row.components),JSON.stringify(row.provenance)]);
      }
      const remaining = ["reviewed-arborio-barley","reviewed-arborio-grain"];
      assert.deepEqual((await lookup("arborio rice")).direct.map(row=>row.id).sort(), remaining);
      assert.deepEqual((await search(pageParams("arborio rice"))).direct.map(row=>row.id).sort(), remaining);
      const legacy = await fetch(legacyUrl+"?"+new URLSearchParams({ingredient:"arborio rice"}));
      assert.equal(legacy.status,200);
      assert.deepEqual((await legacy.json() as {items:{id:string}[]}).items.map(row=>row.id).sort(),remaining);
      for (const row of rows) {
        const target = row.components[0].item;
        const result = await lookup(target);
        assert.ok(!result.related.some(card => card.id===row.id));
        if (target==="saffron") assert.ok(result.related.some(card => card.id==="reviewed-arborio-other-rice"));
        const stored = (await client.query("SELECT id FROM substitutions WHERE id=$1",[row.id])).rows;
        assert.equal(stored.length,1);
        await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[row.id,JSON.stringify({action:"Subsequently authored fixture"})]);
        assert.ok((await lookup("arborio rice")).direct.some(card=>card.id===row.id));
      }
    } finally {
      await client.query("DELETE FROM substitutions WHERE ingredient_id IN ($1,$2)",fixtureOwners);
      await client.query("DELETE FROM substitution_ingredients WHERE id IN ($1,$2)",fixtureOwners);
    }
  }

  {
    const rows = [{"id":"1f6a9f49-012a-49a9-aa31-c3793059c396","text":"salt (general)","signature":"seasoned rice vinegar => salt | context:general","context":"general","components":[{"item":"salt"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e69a15d0","ingredient_processed_id":"3adb52be","substitution_original_id":"305e275e","substitution_processed_id":"31c14cda"}],"ingredientId":"1f74ff83-5aee-4fd8-9dea-1c5df4197d86"},{"id":"1f209299-232a-4311-8ba4-b491588c938c","text":"sugar (general)","signature":"seasoned rice vinegar => sugar | context:general","context":"general","components":[{"item":"sugar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e69a15d0","ingredient_processed_id":"3adb52be","substitution_original_id":"b114aa9f","substitution_processed_id":"1c8db4ed"}],"ingredientId":"1f74ff83-5aee-4fd8-9dea-1c5df4197d86"},{"id":"df5afa66-e387-44fe-9d4b-48f11a885f07","text":"vodka (general)","signature":"seasoned rice vinegar => vodka | context:general","context":"general","components":[{"item":"vodka"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e69a15d0","ingredient_processed_id":"3adb52be","substitution_original_id":"f30192ec","substitution_processed_id":"6c82d0b3"}],"ingredientId":"1f74ff83-5aee-4fd8-9dea-1c5df4197d86"},{"id":"5e2d7f44-c2fe-4103-a70f-9918d140d121","text":"jar (general)","signature":"sea salt => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"67f2714a","ingredient_processed_id":"13a7dda3","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"a66e2ea0-0f92-445a-b759-f5590186f95c"}];
    const cases = [
      { ingredient: "seasoned rice vinegar", owner: rows[0].ingredientId, keep: "white rice vinegar" },
      { ingredient: "sea salt", owner: rows[3].ingredientId, keep: "kosher salt" },
    ];
    const others = "fixture-pantry-guard-other";
    const fixtureOwners = [...cases.map(x => x.owner), others];
    try {
      for (const { ingredient, owner, keep } of cases) {
        await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)", [owner,ingredient]);
        await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES($1,$2,$3)", [owner+"-kept",owner,keep]);
      }
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,'other fixture ingredient')", [others]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES($1,$2,'jar (general)')", [others+"-jar",others]);
      for (const row of rows) {
        await client.query(
          "INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
          [row.id,row.ingredientId,row.text,row.signature,row.context,JSON.stringify(row.components),JSON.stringify(row.provenance)]);
      }
      for (const { ingredient, owner } of cases) {
        assert.deepEqual((await lookup(ingredient)).direct.map(row=>row.id), [owner+"-kept"], ingredient);
        assert.deepEqual((await search(pageParams(ingredient))).direct.map(row=>row.id), [owner+"-kept"]);
        const legacy = await fetch(legacyUrl+"?"+new URLSearchParams({ingredient}));
        assert.equal(legacy.status,200);
        assert.deepEqual((await legacy.json() as {items: {id:string}[]}).items.map(row=>row.id),[owner+"-kept"]);
      }
      for (const row of rows) {
        const target = row.components[0].item;
        const reverse = await lookup(target);
        assert.ok(!reverse.related.some(card=>card.id===row.id),row.text);
        if (target==="jar") assert.ok(reverse.related.some(card=>card.id===others+"-jar"));
        assert.equal((await client.query("SELECT id FROM substitutions WHERE id=$1",[row.id])).rows.length,1);
        await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[row.id,JSON.stringify({action:"Subsequently authored fixture"})]);
        const ingredient = cases.find(c=>c.owner===row.ingredientId)!.ingredient;
        assert.ok((await lookup(ingredient)).direct.some(card=>card.id===row.id),"Author edits must defeat the import pin");
      }
    } finally {
      await client.query("DELETE FROM substitutions WHERE ingredient_id IN ($1,$2,$3)",fixtureOwners);
      await client.query("DELETE FROM substitution_ingredients WHERE id IN ($1,$2,$3)",fixtureOwners);
    }
  }

  {
    const imports = [{"term":"pineapple juice","row":{"id":"432ba061-a686-4df8-a5df-17ec5edc72b0","text":"jar (general)","signature":"pineapple juice => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f4e1a552","ingredient_processed_id":"38463f5e","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"acf05330-d7fc-43e7-9f90-1d9a13ff41e1"}},{"term":"garlic scape","row":{"id":"aee47bd0-10e2-4509-88d1-350341cc14be","text":"jar (general)","signature":"garlic scape => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"6092fe74","ingredient_processed_id":"0596c83a","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"38b88d27-97a9-436b-9814-8c88a767d1cf"}},{"term":"pineapple","row":{"id":"bbeb082f-f21b-4151-8e93-158b2be629f8","text":"jar (general)","signature":"pineapple => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"85926054","ingredient_processed_id":"a38e0aaf","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"f3606812-c2c3-4f74-9a40-5dbc4fc381e9"}},{"term":"ground ginger","row":{"id":"5c62a98b-2e67-49d4-86fb-cd855edcb80f","text":"jar (general)","signature":"ground ginger => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"583b1fb2","ingredient_processed_id":"416e8240","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"d5fd3c9c-0092-49fc-96c0-bfe415799f13"}},{"term":"jalapeno","row":{"id":"53fbd2d1-5706-4d59-90c1-b4abec31ac89","text":"jar (general)","signature":"jalapeno => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"169bf83e","ingredient_processed_id":"2a11033b","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"81ed094a-87cb-4ab4-8c1d-c2ba08fb62e4"}},{"term":"jalapeno pepper","row":{"id":"b1fb3826-ed8f-4d0c-bbba-d0e5ecf91f70","text":"jar (seasoning)","signature":"jalapeno pepper => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ae734565","ingredient_processed_id":"ed3207af","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"b56d77c2-b544-4626-96aa-38e2b3981d59"}},{"term":"canned jalapeno pepper","row":{"id":"f981cca7-0471-48c5-aa05-3eee2a5f7de0","text":"jar (seasoning)","signature":"canned jalapeno pepper => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"6ef81596","ingredient_processed_id":"57f29950","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"c91342dd-7d7b-44f1-a6e3-f2f5d2a6911e"}},{"term":"pitted ripe olive","row":{"id":"df7d0641-aaf1-4216-a8d9-ced5b57fe5ae","text":"jar (general)","signature":"pitted ripe olive => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f8d16826","ingredient_processed_id":"ea9b1a7e","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"88945a98-4873-4091-8d14-af366300810d"}},{"term":"corned beef","row":{"id":"b7ada633-1a28-447d-ae96-7b0a2e03aa69","text":"jar (general)","signature":"corned beef => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"61da77af","ingredient_processed_id":"e4cf3369","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"cca0a914-83e5-45fc-89ff-d0186d3fc5f3"}},{"term":"marshmallow","row":{"id":"fa4396ce-2835-4964-868e-ea5ec3dfe465","text":"jar (general)","signature":"marshmallow => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8111d742","ingredient_processed_id":"8a93113d","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"e3319ff3-9c3f-44ea-9744-a0009b610f29"}},{"term":"peanut butter chip","row":{"id":"fb356963-e57f-4bf8-9809-0ab335e31caf","text":"jar (dairy)","signature":"peanut butter chip => jar | context:dairy","context":"dairy","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5ac9fb7c","ingredient_processed_id":"4c9fff9c","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"de238cdf-b4e8-4317-8650-4af56e545169"}}];
    const owners = [...new Map(imports.map(({term,row})=>[row.ingredientId,term])).entries()];
    const ownerIds = [...owners.map(([id])=>id),"reviewed-container-control-owner"];
    const kept = (term:string)=>owners.filter(([,q])=>q===term).map(([id])=>id+"-food").sort();
    const terms = [...new Set(owners.map(([,q])=>q))];
    try {
      for (const [id,term] of owners) {
        await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)",[id,term]);
        await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES($1,$2,$3)",[id+"-food",id,"Fixture food option "+id]);
      }
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES('reviewed-container-control-owner','container test control')");
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES('reviewed-container-control-card','reviewed-container-control-owner','jar (general)')");
      for (const {row} of imports) {
        await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
          [row.id,row.ingredientId,row.text,row.signature,row.context,JSON.stringify(row.components),JSON.stringify(row.provenance)]);
      }
      for (const term of terms) {
        assert.deepEqual((await lookup(term)).direct.map(c=>c.id).sort(),kept(term),term);
        assert.deepEqual((await search(pageParams(term))).direct.map(c=>c.id).sort(),kept(term));
        const response=await fetch(legacyUrl+"?"+new URLSearchParams({ingredient:term}));
        assert.equal(response.status,200);
        assert.deepEqual((await response.json() as {items:{id:string}[]}).items.map(c=>c.id).sort(),kept(term));
      }
      const reverse=(await lookup("jar")).related.map(c=>c.id);
      assert.ok(reverse.includes("reviewed-container-control-card"));
      for (const {row,term} of imports) {
        assert.ok(!reverse.includes(row.id));
        assert.equal((await client.query("SELECT id FROM substitutions WHERE id=$1",[row.id])).rows.length,1);
        await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[row.id,JSON.stringify({action:"Later authored fixture"})]);
        assert.ok((await lookup(term)).direct.some(c=>c.id===row.id),row.id);
      }
    } finally {
      for(const id of ownerIds) {
        await client.query("DELETE FROM substitutions WHERE ingredient_id=$1",[id]);
        await client.query("DELETE FROM substitution_ingredients WHERE id=$1",[id]);
      }
    }
  }

  // These observed false-empty queries are exact fallbacks only.
  for (const [i, plural, singular, qualified] of [
    [0, "mustard seeds", "mustard seed", "yellow mustard seeds"],
    [1, "coriander seeds", "coriander seed", "ground coriander seeds"],
    [2, "red lentils", "red lentil", "canned red lentils"],
    [3, "flaxseed", "flax seed", "toasted flaxseed"],
    [4, "ground flaxseed", "ground flax seed", "golden ground flaxseed"],
    [5, "old-fashioned rolled oats", "old fashioned oat", "instant rolled oats"],
    [6, "oat groats", "oat groat", "toasted oat groats"],
    [7, "rolled oats", "rolled oat", "quick rolled oats"],
    [8, "steel-cut oats", "steel cut oat", "cooked steel-cut oats"],
    [9, "shrimp chips", "shrimp chip", "dried shrimp chips"],
    [10, "shropshire blue", "shropshire blue cheese", "aged shropshire blue"],
    [11, "silverwasser", "silberwasser", "alcohol-free silverwasser"],
    [12, "sorghum molasses", "sorghum molass", "blackstrap molasses"],
    [13, "strawberries", "strawberry", "dried strawberries"],
    [14, "strawberry preserves", "strawberry preserve", "strawberry jam"],
    [15, "stilton", "stilton cheese", "white stilton"],
    [16, "sunflower seeds", "sunflower seed", "roasted sunflower seeds"],
    [17, "sunflower sprouts", "sunflower sprout", "mung bean sprouts"],
    [18, "sunchoke", "jerusalem artichoke", "artichoke heart"],
    [19, "sun-dried tomatoes", "sun dried tomato", "oil-packed sun-dried tomatoes"],
    [20, "sweet-and-sour sauce", "sweet and sour sauce", "sweet chili sauce"],
    [21, "frisée", "frisee", "fresh frisée"],
    [22, "macaroons", "macaroon", "coconut macaroons"],
    [23, "crème fraîche", "creme fraiche", "reduced-fat crème fraîche"],
    [31, "tomme crayeuse", "tomme crayeuse cheese", "aged tomme crayeuse"],
    [32, "tomme de savoie", "tomme de savoie cheese", "smoked tomme de savoie"],
    [33, "corn tortillas", "corn tortilla", "blue corn tortillas"],
    [34, "flour tortillas", "flour tortilla", "whole wheat flour tortillas"],
    [35, "turnip greens", "turnip green", "baby turnip greens"],
    [36, "dandelion greens", "dandelion", "dried dandelion greens"],
  ] as const) {
    const source = "bounded-plural-source-" + i;
    const qualifiedSource = source + "-qualified";
    const exactSource = source + "-exact";
    const taggedId = source + "-tagged";
    const untaggedId = source + "-untagged";
    const qualifiedId = qualifiedSource + "-own";
    const exactId = exactSource + "-own";
    await client.query("INSERT INTO substitution_ingredients (id, ingredient) VALUES ($1, $2), ($3, $4)",
      [source, singular, qualifiedSource, qualified]);
    await client.query(`
      INSERT INTO substitutions (id, ingredient_id, text, diet_tags) VALUES
        ($1, $2, 'Tagged native fixture', '["vegan"]'),
        ($3, $2, 'Untagged native fixture', '[]'),
        ($4, $5, 'Separate qualified fixture', '[]')
    `, [taggedId, source, untaggedId, qualifiedId, qualifiedSource]);

    const normally = await lookup(singular);
    assert.equal(normally.direct.length, 2, singular);
    const spacedUppercase = plural.toUpperCase().replace(" ", "  ");
    const fallback = await lookup("  " + spacedUppercase + "  ");
    assert.equal(fallback.ingredient, i === 12 ? "Sorghum molasses" : singular, plural);
    assert.deepEqual(fallback.direct, normally.direct, plural + " direct cards");
    if (i === 5) {
      assert.deepEqual((await lookup("old fashioned rolled oats")).direct, normally.direct);
      assert.equal((await lookup("quick-cooking rolled oats")).direct.length, 0);
    }
    if (i === 12) {
      assert.deepEqual((await lookup("sorghum syrup")).direct, normally.direct);
      assert.deepEqual((await lookup("sorghum syrup", "vegan")).direct.map(row=>row.id), [taggedId]);
      assert.equal((await lookup("sorghum flour")).direct.length, 0);
      assert.equal((await lookup("blackstrap sorghum molasses")).direct.length, 0);
      await client.query("INSERT INTO substitution_ingredients (id, ingredient) VALUES ('separate-labeled-sorghum-syrup', 'sorghum syrup')");
      await client.query("INSERT INTO substitutions (id, ingredient_id, text) VALUES ('separate-sorghum-syrup-card','separate-labeled-sorghum-syrup','Separate exact sorghum syrup fixture')");
      assert.deepEqual((await lookup("sorghum syrup")).direct.map(row=>row.id), ["separate-sorghum-syrup-card"]);
    }
    if (i === 18 || i === 19) {
      const second = i === 18 ? "sunchokes" : "sundried tomatoes";
      assert.deepEqual((await lookup(second)).direct, normally.direct);
      assert.deepEqual((await lookup(second, "vegan")).direct.map(row=>row.id), [taggedId]);
      const suffix=source+"-second";
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)",[suffix,second]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES($1,$2,'Independently named second spelling')",[suffix+"-own",suffix]);
      assert.deepEqual((await lookup(second)).direct.map(row=>row.id),[suffix+"-own"]);
    }
    if (i === 23) {
      for (const spelling of ["crème fraiche", "creme fraîche", "cre\u0300me frai\u0302che"]) {
        assert.deepEqual((await lookup(spelling)).direct, normally.direct);
        assert.deepEqual((await lookup(spelling, "vegan")).direct.map(row => row.id), [taggedId]);
      }
      assert.deepEqual((await lookup("crème fraîche powder")).direct, []);
      const reverseSource = source + "-reverse";
      await client.query("INSERT INTO substitution_ingredients (id, ingredient) VALUES ($1, 'Unrelated casserole fixture')", [reverseSource]);
      await client.query("INSERT INTO substitutions (id, ingredient_id, text) VALUES ($1, $2, 'crème fraîche')", [reverseSource + "-swap", reverseSource]);
      const withReverse = await lookup(plural);
      assert.deepEqual(withReverse.direct, normally.direct);
      assert.ok(withReverse.related.some(row => row.id === reverseSource + "-swap"));
    }
    if (i === 4) {
      const whole = await lookup("flax seed");
      assert.equal(whole.ingredient, "flax seed");
      assert.ok(whole.direct.length > 0);
      assert.ok(whole.direct.every(row => !fallback.direct.some(card => card.id === row.id)));
      assert.equal((await lookup("ground golden flaxseed")).direct.length, 0);
    }
    assert.deepEqual((await lookup(plural, "vegan")).direct.map(row => row.id), [taggedId]);
    assert.deepEqual((await lookup(qualified)).direct.map(row => row.id), [qualifiedId]);

    const legacyResponse = await fetch(legacyUrl + "?" + new URLSearchParams({ ingredient: plural }));
    assert.equal(legacyResponse.status, 200);
    const legacy = await legacyResponse.json() as { items: Row[] };
    assert.ok(!legacy.items.some(row => [taggedId, untaggedId].includes(row.id)), "Cook aliases do not change legacy lookup");

    await client.query("INSERT INTO substitution_ingredients (id, ingredient) VALUES ($1, $2)", [exactSource, plural]);
    if (i === 23) {
      assert.deepEqual((await lookup(plural)).direct, [], "an empty exact-label group still takes priority");
    }
    if (i === 21 || i === 22) {
      const separateLabel = i === 21 ? "friselle" : "macaron";
      const separateSource = source + "-separate";
      await client.query("INSERT INTO substitution_ingredients (id, ingredient) VALUES ($1, $2)",
        [separateSource, separateLabel]);
      await client.query("INSERT INTO substitutions (id, ingredient_id, text) VALUES ($1, $2, 'Unrelated source swap')",
        [separateSource + "-swap", separateSource]);
      assert.deepEqual((await lookup(separateLabel)).direct.map(row => row.id), [separateSource + "-swap"]);
      assert.deepEqual((await lookup(i === 21 ? "fnsee" : "macaron shells")).direct, []);
      assert.deepEqual((await lookup(plural)).direct, [], "an empty exact-label group still takes priority");
    }

    await client.query("INSERT INTO substitutions (id, ingredient_id, text) VALUES ($1, $2, 'Exact catalog fixture')",
      [exactId, exactSource]);
    const exact = await lookup(plural);
    assert.equal(exact.ingredient, plural);
    assert.deepEqual(exact.direct.map(row => row.id), [exactId], "existing exact labels keep priority");
  }

  await client.query(`
    INSERT INTO substitution_ingredients (id, ingredient) VALUES
      ('clam-review', 'Clam'), ('mahi-review', 'Mahi mahi'), ('dcran-review', 'Dried cranberry');
    INSERT INTO substitutions (id, ingredient_id, text, diet_tags) VALUES
      ('clam-reviewed', 'clam-review', 'Cockle', '[]'),
      ('mahi-reviewed', 'mahi-review', 'Swordfish', '[]'),
      ('dcran-reviewed', 'dcran-review', 'Dried blueberry', '["vegan"]');
  `);
  assert.deepEqual((await lookup("clams")).direct.map((row) => row.id), ["clam-reviewed"]);
  const mahiBaseline = await lookup("mahi mahi");
  const mahiAlternate = await lookup("mahi-mahi");
  assert.deepEqual(mahiAlternate.direct, mahiBaseline.direct, "the exact fallback keeps both canonical fixture rows");
  assert.ok(mahiAlternate.direct.some(row => row.id === "mahi-reviewed"));
  assert.ok(mahiAlternate.direct.some(row => row.id === "reviewed-ordinary-6"), "do not hide a canonical fixture row");
  assert.deepEqual((await lookup("dried cranberries", "vegan")).direct.map((row) => row.id), ["dcran-reviewed"]);
  assert.deepEqual((await lookup("clams", "vegan")).direct, []);
  assert.deepEqual((await lookup("canned clams")).direct, []);
  await client.query(`
    INSERT INTO substitution_ingredients (id, ingredient) VALUES ('clams-exact', 'Clams');
    INSERT INTO substitutions (id, ingredient_id, text) VALUES ('clam-exact-only', 'clams-exact', 'Exact label swap');
  `);
  assert.deepEqual((await lookup("clams")).direct.map((row) => row.id), ["clam-exact-only"]);

  const reviewedQualifiedLabels = [
    ["osetra caviar", "ossetra caviar"],
    ["harusame noodle", "harusame"],
    ["dried chile de árbol", "chile de árbol dried"],
    ["dried pequin chile", "pequin pepper dried"],
    ["fresh habanero pepper", "habanero fresh"],
  ];
  for (const [i, [typed, label]] of reviewedQualifiedLabels.entries()) {
    const key = "printed-qualified-" + i;
    await client.query("INSERT INTO substitution_ingredients (id, ingredient) VALUES ($1, $2)", [key, label]);
    await client.query(
      `INSERT INTO substitutions (id, ingredient_id, text, ratio, diet_tags) VALUES
       ($1, $2, 'Tagged fixture option', 'fixture only', '["vegan"]'),
       ($3, $2, 'Other fixture option', NULL, '[]')`,
      [key + "-tagged", key, key + "-ordinary"],
    );
    const canonical = await lookup(label);
    assert.equal(canonical.ingredient, label);
    assert.ok(canonical.direct.some(r => r.id === key + "-tagged"));
    assert.ok(canonical.direct.some(r => r.id === key + "-ordinary"));
    const found = await lookup(typed);
    assert.equal(found.ingredient, label);
    assert.deepEqual(found.direct, canonical.direct, typed);
    assert.deepEqual((await lookup(typed, "vegan")).direct, (await lookup(label, "vegan")).direct, typed);
    await client.query("INSERT INTO substitution_ingredients (id, ingredient) VALUES ($1, $2)", [key + "-exact", typed]);
    await client.query("INSERT INTO substitutions (id, ingredient_id, text) VALUES ($1, $2, 'Explicit catalog option')",
      [key + "-exact-option", key + "-exact"]);
    assert.deepEqual((await lookup(typed)).direct.map(r => r.id), [key + "-exact-option"], typed);
    assert.deepEqual((await lookup(typed, "vegan")).direct, [], typed + " never falls through an explicit label");
  }

  const blackEyeAliases = ["black-eyed pea", "black eyed peas", "black-eyed peas"];
  await client.query("INSERT INTO substitution_ingredients (id, ingredient) VALUES ('reviewed-black-eye', 'black eyed pea')");
  await client.query(`INSERT INTO substitutions (id, ingredient_id, text, ratio, diet_tags) VALUES
    ('reviewed-black-eye-tagged', 'reviewed-black-eye', 'Existing legume swap', 'fixture only', '["vegan"]'),
    ('reviewed-black-eye-ordinary', 'reviewed-black-eye', 'Other legume swap', NULL, '[]')`);
  const blackEyeCanonical = await lookup("black eyed pea");
  assert.equal(blackEyeCanonical.ingredient, "black eyed pea");
  assert.equal(blackEyeCanonical.direct.length, 2);
  for (const [i, alias] of blackEyeAliases.entries()) {
    const result = await lookup(alias);
    assert.equal(result.ingredient, "black eyed pea");
    assert.deepEqual(result.direct, blackEyeCanonical.direct, alias);
    assert.deepEqual((await lookup(alias, "vegan")).direct, (await lookup("black eyed pea", "vegan")).direct, alias);
    const key = "explicit-black-eye-" + i;
    await client.query("INSERT INTO substitution_ingredients (id, ingredient) VALUES ($1, $2)", [key, alias]);
    await client.query("INSERT INTO substitutions (id, ingredient_id, text) VALUES ($1, $2, 'Exact catalog fixture')", [key + "-row", key]);
    assert.deepEqual((await lookup(alias)).direct.map(r => r.id), [key + "-row"], alias);
    assert.deepEqual((await lookup(alias, "vegan")).direct, [], alias + " must not fall back past an exact label");
  }
  for (const q of ["canned black-eyed peas", "black eyed pea dried", "cowpea", "yellow eye bean"]) {
    assert(!(await lookup(q)).direct.some(r => r.id.startsWith("reviewed-black-eye-")), q);
  }

  // These isolated import labels were reproduced on the public Cook endpoint.
  // Clear this test's temporary fixtures so another exact-label control cannot
  // obscure which group owns the query. The real tables are not touched.
  await client.query(`
    TRUNCATE pg_temp.substitutions, pg_temp.substitution_ingredients;
    INSERT INTO substitution_ingredients(id, ingredient) VALUES
      ('molass', 'molass'), ('sorghum', 'sorghum molass'), ('blackstrap', 'blackstrap molass'),
      ('pomegranate', 'pomegranate molass'), ('molasses-sugar', 'Molasses sugar');
    INSERT INTO substitutions (id, ingredient_id, text, ratio, diet_tags) VALUES
      ('m-1','molass','Dark corn syrup','1:1','[]'), ('m-2','molass','Date syrup',NULL,'["vegan"]'),
      ('s-1','sorghum','Sorghum only',NULL,'[]'), ('b-1','blackstrap','Blackstrap only',NULL,'[]'),
      ('p-1','pomegranate','Pomegranate only',NULL,'[]'), ('ms-1','molasses-sugar','Sugar only',NULL,'[]');
  `);
  for (const [query, label, ids] of [
    [" Molasses ", "Molasses", ["m-1", "m-2"]],
    ["blackstrap molasses", "Blackstrap molasses", ["b-1"]],
    ["pomegranate molasses", "Pomegranate molasses", ["p-1"]],
    ["sorghum molasses", "Sorghum molasses", ["s-1"]],
    ["sorghum syrup", "Sorghum molasses", ["s-1"]],
    ["molasses sugar", "Molasses sugar", ["ms-1"]],
  ] as const) {
    const result = await lookup(query);
    assert.equal(result.ingredient, label);
    assert.deepEqual(result.direct.map(row => row.id), ids);
    assert.ok(result.direct.every(row => row.ingredient === label));
  }
  assert.deepEqual((await lookup("molasses", "vegan")).direct.map(row => row.id), ["m-2"]);
  for (const qualified of ["light molasses", "molasses powder", "blackstrap sorghum molasses", "pomegranate molasses syrup"]) {
    assert.deepEqual((await lookup(qualified)).direct, []);
  }
  await client.query(`
    INSERT INTO substitutions(id, ingredient_id, text)
      SELECT 'm-page-' || n, 'molass', 'Maryland fixture ' || n FROM generate_series(1, 25) n;
  `);
  const molassesPaged = paramsFor("molasses");
  molassesPaged.set("directPages", "1");
  const molassesFirst = await search(molassesPaged);
  assert.equal(molassesFirst.direct.length, 24);
  assert.ok(molassesFirst.directPage?.nextCursor);
  molassesPaged.set("directCursor", molassesFirst.directPage!.nextCursor!);
  const molassesNext = await search(molassesPaged);
  assert.equal(molassesNext.direct.length, 3);
  assert.ok(molassesNext.direct.every(row => row.ingredient === "Molasses"));
  assert.equal(new Set([...molassesFirst.direct, ...molassesNext.direct].map(row => row.id)).size, 27);
  await client.query("INSERT INTO substitution_ingredients(id, ingredient) VALUES ('exact-molasses', 'MOLASSES')");
  assert.deepEqual((await lookup("molasses")).direct, [], "an exact ingredient group wins even with no swaps");
  await client.query("INSERT INTO substitutions(id, ingredient_id, text) VALUES ('exact-molasses-1', 'exact-molasses', 'Exact source swap')");
  const molassesExact = await lookup("molasses");
  assert.equal(molassesExact.ingredient, "MOLASSES");
  assert.deepEqual(molassesExact.direct.map(row => row.id), ["exact-molasses-1"]);

  // Exact reviewed input spellings; never erase a product qualifier.
  for (const [ownerId, canonical, swap, aliases] of [
    ["fixture-ladyfinger", "Ladyfinger", "Sponge cake", ["ladyfingers", "lady finger", "lady fingers"]],
    ["fixture-licor", "Licor 43", "Tuaca", ["licor 43®"]],
    ["fixture-tapioca", "Quick cooking tapioca", "Cornstarch", ["quick-cooking tapioca"]],
    ["fixture-instant-tapioca", "Instant tapioca", "Tapioca pearls", []],
  ] as const) {
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [ownerId, canonical]);
    await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ($1,$2,$3)", [ownerId + "-swap", ownerId, swap]);
    for (const alias of aliases) {
      assert.deepEqual((await lookup(alias)).direct.map(row => row.id), [ownerId + "-swap"], alias);
    }
  }
  for (const qualified of ["gluten-free ladyfingers", "licor 43 horchata®", "young leyden", "quick-cooking pearl tapioca", "quick-cooking tapioca flour"]) {
    assert.deepEqual((await lookup(qualified)).direct, [], qualified);
  }
  assert.deepEqual((await lookup("instant tapioca")).direct.map(row => row.id), ["fixture-instant-tapioca-swap"]);
  await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ('fixture-exact-tapioca','Quick-Cooking Tapioca')");
  assert.deepEqual((await lookup("quick-cooking tapioca")).direct, [], "empty exact tapioca label wins over fallback");
  await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ('fixture-exact-ladyfingers','Ladyfingers')");
  assert.deepEqual((await lookup("ladyfingers")).direct, [], "empty exact label must win over fallback");
  await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES ('fixture-exact-ladyfingers-swap','fixture-exact-ladyfingers','Different exact swap')");
  assert.deepEqual((await lookup("ladyfingers")).direct.map(row => row.id), ["fixture-exact-ladyfingers-swap"]);

  // Match only the reviewed literal phrasings; keep exact qualified owners authoritative.
  {
    const cases = [
      ["all-purpose flour for thickening", "all-purpose flour (for thickening)", "thicken-flour"],
      ["fresh herbs", "herbs (fresh)", "fresh-herbs"],
      ["one clove of garlic", "garlic (1 clove)", "one-clove"],
      ["1 clove garlic", "garlic (1 clove)", "one-clove"],
      ["beef or chicken broth", "broth (beef or chicken)", "either-broth"],
    ] as const;
    const owners = new Map(cases.map(([, owner, id]) => [id, owner]));
    for (const [id, owner] of owners) {
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)", ["phrase-" + id, owner]);
      await client.query(`INSERT INTO substitutions(id,ingredient_id,text,components,diet_tags)
        VALUES($1,$2,'Reviewed component fixture','[{"item":"fixture powder","amount":0.5,"unit":"cup"}]','["vegan"]')`,
        ["phrase-swap-" + id, "phrase-" + id]);
    }
    for (const [query, owner, id] of cases) {
      const result = await lookup(query);
      assert.deepEqual(result.direct.map(row => row.id), ["phrase-swap-" + id], query);
      assert.deepEqual(result.direct, (await lookup(owner)).direct, query);
      assert.deepEqual((await search(pageParams(query))).direct, result.direct, query);
      assert.deepEqual((await lookup(query, "vegan")).direct, result.direct, query);
    }
    for (const [n, control] of ["two cloves of garlic", "dried herbs", "all-purpose flour for baking", "chicken broth"].entries()) {
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)", ["phrase-control-" + n, control]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES($1,$2,'Different use fixture')",
        ["phrase-control-swap-" + n, "phrase-control-" + n]);
      assert.deepEqual((await lookup(control)).direct.map(row => row.id), ["phrase-control-swap-" + n]);
    }
    for (const [n, [query]] of cases.entries()) {
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)", ["phrase-exact-" + n, query]);
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES($1,$2,'Exact owner fixture')",
        ["phrase-exact-swap-" + n, "phrase-exact-" + n]);
      assert.deepEqual((await lookup(query)).direct.map(row => row.id), ["phrase-exact-swap-" + n]);
      assert.deepEqual((await lookup(query, "vegan")).direct, [], "diet filter must not fall through to the alias");
    }
  }

});

test("cook related continuation recovers displaced rows without changing direct or legacy Cook pages", {
  skip: localUrl ? false : "Set CHE13_POSTGRES_URL to the local ChefSire test database.",
}, async (t) => {
  const url = new URL(localUrl!);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.pathname === "/chef_substitution_test");
  const client = new pg.Client({ connectionString: localUrl });
  await client.connect();
  t.after(() => client.end());
  await client.query(`
    CREATE TEMP TABLE substitution_ingredients (id text PRIMARY KEY, ingredient text NOT NULL, aliases jsonb NOT NULL DEFAULT '[]');
    CREATE TEMP TABLE substitutions (
      id text PRIMARY KEY, ingredient_id text NOT NULL, text text NOT NULL, components jsonb NOT NULL DEFAULT '[]',
      method jsonb NOT NULL DEFAULT '{}', ratio text, context text, signature text NOT NULL DEFAULT '',
      diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]', provenance jsonb NOT NULL DEFAULT '[]', variants jsonb NOT NULL DEFAULT '[]'
    );
    INSERT INTO substitution_ingredients(id, ingredient) VALUES ('d', 'Test herb'), ('r', 'Test herb blend');
    INSERT INTO substitutions(id, ingredient_id, text) SELECT 'd' || n, 'd', 'Direct ' || lpad(n::text, 3, '0') FROM generate_series(1, 25) n;
    INSERT INTO substitutions(id, ingredient_id, text, diet_tags)
      SELECT 'r' || n, 'r', 'Related ' || lpad(n::text, 3, '0'), CASE WHEN n % 2 = 0 THEN '["vegan"]'::jsonb ELSE '[]'::jsonb END
      FROM generate_series(1, 30) n;
  `);
  const app = express();
  app.get("/api/substitutions", (req, res, next) =>
    findCookSwaps(drizzle(client) as unknown as Parameters<typeof findCookSwaps>[0], req, res).catch(next));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const lookup = async (options: Record<string, string> = {}, expected = 200) => {
    const params = new URLSearchParams({ q: "test herb", view: "cook", directPages: "1", ...options });
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/substitutions?${params}`);
    assert.equal(response.status, expected, await response.clone().text());
    return response.json();
  };
  const legacy = await lookup();
  const { relatedPage, ...opted } = await lookup({ relatedPages: "1" });
  assert.deepEqual(opted, legacy);
  assert.match(relatedPage.nextCursor, /^r\./);
  assert.equal(legacy.related.at(-1).id, "r24");

  await client.query("INSERT INTO substitutions(id, ingredient_id, text, ratio) VALUES ('new', 'r', 'New measured related match', '1:1')");
  await lookup({ relatedPages: "1", relatedCursor: relatedPage.nextCursor }, 409);
  const nextSearch = await lookup({ relatedPages: "1" });
  assert.deepEqual(nextSearch.direct, legacy.direct);
  assert.equal(nextSearch.related.some((row: Row) => row.id === "r24"), false);

  const relatedCursor = nextSearch.relatedPage.nextCursor;
  const directCursor = nextSearch.directPage.nextCursor;
  await lookup({ relatedCursor }, 400);
  await lookup({ relatedPages: "1", relatedCursor: directCursor }, 400);
  await lookup({ directCursor: relatedCursor }, 400);
  await lookup({ relatedPages: "1", relatedCursor, directCursor }, 400);
  await lookup({ relatedPages: "1", relatedCursor, diet: "vegan" }, 409);
  const continuation = await lookup({ relatedPages: "1", relatedCursor });
  assert.deepEqual(Object.keys(continuation).sort(), ["related", "relatedPage"]);
  assert.equal(continuation.related[0].id, "r24");
  assert.equal(continuation.relatedPage.nextCursor, null);
  const directOnly = await lookup({ directCursor, relatedPages: "1" });
  assert.deepEqual(Object.keys(directOnly).sort(), ["direct", "directPage"]);
  const vegan = await lookup({ relatedPages: "1", diet: "vegan" });
  assert.equal(vegan.related.length, 15);
  assert.ok(vegan.related.every((row: Row) => row.dietTags.includes("vegan")));
});

test("Cook withholds exact finished-dish fragments and keeps authored forms", {
  skip: localUrl ? false : "Set CHE13_POSTGRES_URL to the local ChefSire test database.",
}, async (t) => {
 const url = new URL(localUrl!);
 assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.pathname === "/chef_substitution_test");
 const pgClient = new pg.Client({ connectionString: localUrl });
 await pgClient.connect();
 t.after(() => pgClient.end());
 await pgClient.query(`CREATE TEMP TABLE substitution_ingredients(id text PRIMARY KEY, ingredient text NOT NULL, aliases jsonb NOT NULL DEFAULT '[]');
 CREATE TEMP TABLE substitutions(id text PRIMARY KEY,ingredient_id text NOT NULL,text text NOT NULL,components jsonb NOT NULL DEFAULT '[]',method jsonb NOT NULL DEFAULT '{}',ratio text NOT NULL DEFAULT '',context text NOT NULL DEFAULT '',signature text NOT NULL DEFAULT '',diet_tags jsonb NOT NULL DEFAULT '[]',allergen_flags jsonb NOT NULL DEFAULT '[]',variants jsonb NOT NULL DEFAULT '[]',provenance jsonb NOT NULL DEFAULT '[]');`);

 const db=drizzle(pgClient) as unknown as Parameters<typeof findCookSwaps>[0];
 const client=pgClient;
 const app=express();
 app.get('/cook',(req,res,next)=>void findCookSwaps(db,req,res).catch(next));
 app.get('/legacy',(req,res,next)=>void findSubstitutions(db,req,res).catch(next));
 const server=app.listen(0,'127.0.0.1'); await new Promise<void>(resolve=>server.once('listening',resolve));
 t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
 const root='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 const legacyUrl=root+'/legacy';
 const pageParams=(q:string)=>new URLSearchParams({q,view:'cook',directPages:'1',relatedPages:'1'});
 const search=async(p:URLSearchParams)=>{const r=await fetch(root+'/cook?'+p);assert.equal(r.status,200);return r.json()};
 const lookup=(q:string)=>search(new URLSearchParams({q,view:'cook'}));
  // Withhold exact malformed imports without changing their stored rows.
  {
    const imports = [
      {"id":"f7f971fb-c62f-4040-96ce-28046bac82de","ingredientId":"62630a76-e9ad-4a3b-bc95-bd37f46f6123","text":"biscuit (baking)","signature":"baking powder => biscuit | context:baking","context":"baking","components":[{"item":"biscuit"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"38a1fb93","ingredient_processed_id":"d4dd4388","substitution_original_id":"f75993c5","substitution_processed_id":"993b5875"}],"owner":"Baking powder"},
      {"id":"90fc58b8-ca9f-409d-b577-a822f84fdbbb","ingredientId":"d3e2778e-6dac-4d46-9359-08615281e8fd","text":"brownie (baking)","signature":"cocoa powder => brownie | context:baking","context":"baking","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"85452010","ingredient_processed_id":"aa3bede4","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}],"owner":"Cocoa powder"},
      {"id":"6c32c070-d08b-4517-b640-915f99d69405","ingredientId":"2725ae45-64a3-4cd7-a139-5a2c3e1b6efb","text":"brownie (general)","signature":"vegetable oil => brownie | context:general","context":"general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"013c62af","ingredient_processed_id":"dd59b086","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}],"owner":"Vegetable oil"},
      {"id":"915487b1-0bc1-4581-8bb0-825031fb5905","ingredientId":"2de3c655-2a4c-4985-8e51-7324ec37732d","text":"cake (general)","signature":"boiling water => cake | context:general","context":"general","components":[{"item":"cake"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"09857dfd","ingredient_processed_id":"7f325772","substitution_original_id":"67a38751","substitution_processed_id":"0bf73583"}],"owner":"boiling water"},
      {"id":"88dfd8d3-a350-4aed-905a-d8ef546359b6","ingredientId":"ccd56325-b73c-4130-9200-2080c2d8c94e","text":"cake (general)","signature":"espresso => cake | context:general","context":"general","components":[{"item":"cake"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"21b2b158","ingredient_processed_id":"6034a966","substitution_original_id":"67a38751","substitution_processed_id":"0bf73583"}],"owner":"espresso"},
      {"id":"d171d6c4-732f-4e35-9023-1aabe3fd9706","ingredientId":"e16addd3-22d1-4882-a613-336fbb0caac3","text":"banana bread (seasoning)","signature":"ground nutmeg => banana bread | context:seasoning","context":"seasoning","components":[{"item":"banana bread"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a6b693c8","ingredient_processed_id":"21533c65","substitution_original_id":"fc4baa18","substitution_processed_id":"ec8625a1"}],"owner":"ground nutmeg"},
      {"id":"cfaca18a-e8e7-4c4f-b256-a954a041e736","ingredientId":"60127d44-6f12-4783-8215-d9d0593fa883","text":"bread pudding (general)","signature":"lemon juice => bread pudding | context:general","context":"general","components":[{"item":"bread pudding"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"98a14795","ingredient_processed_id":"0b7a0d05","substitution_original_id":"96fd7c3a","substitution_processed_id":"ba5fe318"}],"owner":"lemon juice"},
      {"id":"71d7dbb5-7b92-4c1a-9030-5f8707f5f99f","ingredientId":"015465ec-ab63-41b9-96c3-1995e26e17f2","text":"muffin (general)","signature":"stevia powder => muffin | context:general","context":"general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5bdeda9d","ingredient_processed_id":"d20c59bc","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}],"owner":"stevia powder"},
    ];
    for (const row of imports) {
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ($1,$2)", [row.ingredientId,row.owner]);
      await client.query(`INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance)
        VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb),($8,$2,'Reviewed food fixture',$8,'cooking','','[]','[]')`,
        [row.id,row.ingredientId,row.text,row.signature,row.context,JSON.stringify(row.components),JSON.stringify(row.provenance),row.id+"-control"]);
    }
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES ('dish-control-owner','Review fixture')");
    await client.query(`INSERT INTO substitutions(id,ingredient_id,text,context,components,method) VALUES
      ('dish-other-context','dish-control-owner','cake (general)','general','[{"item":"cake"}]','{}'),
      ('dish-authored-compound','dish-control-owner','Cake crumb mixture','baking','[{"item":"cake crumbs","amount":1,"unit":"cup"},{"item":"water","amount":1,"unit":"tsp"}]','{"action":"Mix."}')`);
    assert.deepEqual((await lookup("review fixture")).direct.map(x=>x.id).sort(), ["dish-authored-compound","dish-other-context"]);
    const snapshot = async () => (await client.query("SELECT * FROM substitutions WHERE id=ANY($1::text[]) ORDER BY id", [imports.map(row=>row.id)])).rows;
    const before = await snapshot();
    const withheld = new Set(imports.map(row=>row.id));
    assert.equal(before.length,8);
    for (const row of imports) {
      const controls = imports.filter(peer=>peer.owner===row.owner).map(peer=>peer.id+"-control").sort();
      assert.deepEqual((await lookup(row.owner)).direct.map(x=>x.id),controls);
      assert.deepEqual((await search(pageParams(row.owner))).direct.map(x=>x.id),controls);
      const legacy = await fetch(legacyUrl + "?" + new URLSearchParams({ingredient:row.owner}));
      assert.equal(legacy.status,200);
      assert.deepEqual((await legacy.json() as {items:Row[]}).items.map(x=>x.id),controls);
    }
    for (const item of new Set(imports.map(row=>row.components[0].item))) {
      assert.ok(!(await lookup(item)).related.some(x=>withheld.has(x.id)));
    }
    assert.deepEqual(await snapshot(), before);
    for (const row of imports) {
      await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[row.id,JSON.stringify({action:"Different, reviewed fixture"})]);
      assert.ok((await lookup(row.owner)).direct.some(x=>x.id===row.id));
      await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[row.id]);
    }
    assert.deepEqual(await snapshot(), before);
    for (const row of imports) {
      await client.query("DELETE FROM substitutions WHERE ingredient_id=$1",[row.ingredientId]);
      await client.query("DELETE FROM substitution_ingredients WHERE id=$1",[row.ingredientId]);
    }
  }

});

test("literal qualified wording preserves exact owners in mounted Cook requests", {
  skip: localUrl ? false : "Set CHE13_POSTGRES_URL to the local ChefSire test database.",
}, async (t) => {
 const url = new URL(localUrl!);
 assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.pathname === "/chef_substitution_test");
 const pgClient = new pg.Client({ connectionString: localUrl });
 await pgClient.connect();
 t.after(() => pgClient.end());
 await pgClient.query(`CREATE TEMP TABLE substitution_ingredients(id text PRIMARY KEY, ingredient text NOT NULL, aliases jsonb NOT NULL DEFAULT '[]');
 CREATE TEMP TABLE substitutions(id text PRIMARY KEY,ingredient_id text NOT NULL,text text NOT NULL,components jsonb NOT NULL DEFAULT '[]',method jsonb NOT NULL DEFAULT '{}',ratio text NOT NULL DEFAULT '',context text NOT NULL DEFAULT '',signature text NOT NULL DEFAULT '',diet_tags jsonb NOT NULL DEFAULT '[]',allergen_flags jsonb NOT NULL DEFAULT '[]',variants jsonb NOT NULL DEFAULT '[]',provenance jsonb NOT NULL DEFAULT '[]');`);
 const cases = [
    ["thyme (fresh)", "fresh thyme"],
    ["thyme (dried)", "dried thyme"],
    ["basil (fresh)", "fresh basil"],
    ["basil (dried)", "dried basil"],
    ["yogurt (plain)", "plain yogurt"],
    ["evaporated milk (skim)", "evaporated skim milk"],
    ["whole-wheat pastry flour", "whole wheat pastry flour"],
    ["gluten-free flour", "gluten free flour"],
 ] as const;
 const add=async(id:string,name:string,tag:string[]=[] )=>{
  await pgClient.query('INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)',[id,name]);
  await pgClient.query(`INSERT INTO substitutions(id,ingredient_id,text,context,components,diet_tags) VALUES($1,$2,$3,'baking','[{"item":"fixture powder","amount":0.5,"unit":"cup"}]',$4)`,['row-'+id,id,'Swap for '+name,JSON.stringify(tag)]);
 };
 for(const [i,[,name]] of cases.entries())await add('owner-'+i,name,i===0?['vegan']:[]);
 const distinct=['pastry flour','whole wheat flour','sweetened condensed milk'];
 for(const [i,name] of distinct.entries())await add('distinct-'+i,name);
 const db=drizzle(pgClient) as unknown as Parameters<typeof findCookSwaps>[0], app=express();
 for(const [path,fn] of [['/after',findCookSwaps],['/legacy-after',findSubstitutions]] as const)
  app.get(path,(req,res,next)=>void fn(db,req,res).catch(next));
 const server=app.listen(0,'127.0.0.1');await new Promise<void>((ok,no)=>{server.once('listening',ok);server.once('error',no)});
 t.after(()=>new Promise<void>(r=>server.close(()=>r())));
 const read=async(path:string,q:string,extra:Record<string,string>={})=>{
  const p=new URLSearchParams({q,ingredient:q,view:path.startsWith('/legacy')?'legacy':'cook',directPages:'1',relatedPages:'1',...extra});
  const r=await fetch('http://127.0.0.1:'+(server.address() as AddressInfo).port+path+'?'+p);
  assert.equal(r.status,200);return r.json();
 };
 const snap=async()=> (await pgClient.query('SELECT * FROM substitutions ORDER BY id')).rows;
 const before=await snap();
 for(const [i,[query,target]] of cases.entries()){
  const existing=(await read('/after',target)).direct;
  assert.deepEqual(existing.map((x:any)=>x.id),['row-owner-'+i]);
  assert.deepEqual((await read('/after',query)).direct,existing,query);
  assert.deepEqual((await read('/after',query,{diet:'vegan'})).direct,i===0?existing:[]);
  assert.deepEqual((await read('/after',query,{diet:'gluten-free'})).direct,[]);
  assert.deepEqual((await read('/legacy-after',query)).items, [], query);
 }
 const negatives=['gluten-free pastry flour','gluten-free all-purpose flour','gluten-free flour for bread','evaporated milk (whole)','evaporated whole milk','dry milk (nonfat)','cocoa (unsweetened)','condensed milk (skim)','thyme (ground)','basil (canned)','yogurt (sweetened)'];
 for(const q of negatives)assert.equal((await read('/after',q)).direct.length,0,q);
 for(const [i,q] of distinct.entries())assert.deepEqual((await read('/after',q)).direct.map((x:any)=>x.id),['row-distinct-'+i]);
 assert.deepEqual(await snap(),before);
 for(const [i,[q]] of cases.entries()){
  await add('exact-'+i,q);
  assert.deepEqual((await read('/after',q)).direct.map((x:any)=>x.id),['row-exact-'+i]);
  assert.deepEqual((await read('/after',q,{diet:'vegan'})).direct,[]);
 }
});

test("Cook literal aliases: exact labels, qualifiers, diet and legacy remain distinct", {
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
      diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]', provenance jsonb NOT NULL DEFAULT '[]', variants jsonb NOT NULL DEFAULT '[]'
    );
  `);
  const app = express();
  app.get("/api/legacy-substitutions", async (req, res, next) => {
    try {
      await findSubstitutions(drizzle(client) as unknown as Parameters<typeof findSubstitutions>[0], req, res);
    } catch (err) {
      next(err);
    }
  });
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

  const legacyUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/legacy-substitutions`;

  for (const [i, [input, owner, qualified]] of [
    ["uni", "sea urchin roe", "uni paste"],
    ["jalapeños", "jalapeno", "pickled jalapeños"],
    ["poblano peppers", "poblano pepper", "roasted poblano peppers"],
    ["fettuccine noodles", "fettuccine", "fresh fettuccine noodles"],
    ["pappardelle noodles", "pappardelle", "egg pappardelle noodles"],
    ["chayotes", "chayote", "pickled chayotes"],
    ["serrano peppers", "serrano pepper", "dried serrano peppers"],
    ["habaneros", "habanero", "smoked habaneros"],
    ["creme de violette", "crème de violette", "nonalcoholic creme de violette"],
    ["cracked-wheat", "cracked wheat", "fine cracked-wheat"],
    ["bulghur", "bulgur", "fine bulghur"],
    ["bulgar wheat", "bulgur wheat", "fine bulgar wheat"],
    ["fenugreek seeds", "fenugreek seed", "toasted fenugreek seeds"],
    ["porcini mushrooms", "porcini", "dried porcini mushrooms"],
    ["enoki mushrooms", "enoki mushroom", "pickled enoki mushrooms"],
    ["yoghurt", "yogurt", "frozen yoghurt"],
    ["plain yoghurt", "plain yogurt", "dairy-free plain yoghurt"],
    ["greek yoghurt", "greek yogurt", "sweetened greek yoghurt"],
    ["corn meal", "cornmeal", "self-rising corn meal"],
    ["chick peas", "chickpea", "canned chick peas"],
    ["icing sugars", "icing sugar", "coloured icing sugars"],
    ["almond flours", "almond flour", "blanched almond flours"],
    ["coconut flours", "coconut flour", "toasted coconut flours"],
    ["whole eggs", "whole egg", "pasteurized whole eggs"],
    ["egg yolks", "egg yolk", "powdered egg yolks"],
    ["cherry tomatoes", "cherry tomato", "roasted cherry tomatoes"],
    ["sun-dried tomato", "sun dried tomato", "oil-packed sun-dried tomato"],
    ["rice vinegars", "rice vinegar", "seasoned rice vinegars"],
    ["cider vinegars", "cider vinegar", "sweet cider vinegars"],
    ["tomato pastes", "tomato paste", "double concentrated tomato pastes"],
    ["potato starches", "potato starch", "modified potato starches"],
    ["red bell peppers", "red bell pepper", "roasted red bell peppers"],
  ].entries()) {
    const ownerId = "reviewed-literal-alias-owner-" + i;
    const exactId = ownerId + "-exact";
    await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)", [ownerId, owner]);
    try {
      await client.query(
        "INSERT INTO substitutions(id,ingredient_id,text,diet_tags) VALUES($1,$2,'Tagged native fixture','[\"vegan\"]'),($3,$2,'Untagged native fixture','[]')",
        [ownerId + "-tagged", ownerId, ownerId + "-untagged"]);
      const canonical = await lookup(owner);
      assert.equal(canonical.ingredient, owner);
      assert.equal(canonical.direct.length, 2, owner);
      assert.deepEqual((await lookup(input.toUpperCase().replace(" ", "  "))).direct, canonical.direct, input);
      assert.deepEqual((await lookup(input, "vegan")).direct.map(row => row.id), [ownerId + "-tagged"]);
      assert.deepEqual((await lookup(qualified)).direct, [], qualified);
      const legacy = await fetch(legacyUrl + "?" + new URLSearchParams({ingredient:input}));
      assert.equal(legacy.status, 200);
      assert.ok(!(await legacy.json() as {items: Row[]}).items.some(row => row.id.startsWith(ownerId)));
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)", [exactId,input]);
      assert.deepEqual((await lookup(input)).direct, [], "Even an empty exact label wins");
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES($1,$2,'Exact fixture')", [exactId+"-swap",exactId]);
      assert.deepEqual((await lookup(input)).direct.map(row=>row.id), [exactId+"-swap"]);
    } finally {
      await client.query("DELETE FROM substitutions WHERE ingredient_id IN ($1,$2)", [ownerId,exactId]);
      await client.query("DELETE FROM substitution_ingredients WHERE id IN ($1,$2)", [ownerId,exactId]);
    }
  }
});

test("Cook hides only exact reviewed bare catalog fragments", {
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
      diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]', provenance jsonb NOT NULL DEFAULT '[]', variants jsonb NOT NULL DEFAULT '[]'
    );
  `);
  const app = express();
  app.get("/api/legacy-substitutions", async (req, res, next) => {
    try {
      await findSubstitutions(drizzle(client) as unknown as Parameters<typeof findSubstitutions>[0], req, res);
    } catch (err) {
      next(err);
    }
  });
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

  const legacyUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/legacy-substitutions`;

  const pageParams = (q: string) => new URLSearchParams({q,view:"cook",directPages:"1",relatedPages:"1"});
  {
    const imports = [{"term":"chipotle chile","row":{"id":"fc6b34a2-efc8-47d8-9a38-77c8e93c354f","text":"green (general)","signature":"chipotle chile => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"61d03fa8","ingredient_processed_id":"09200457","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"dd6563cf-2dbd-4e6c-92b2-5cb13e1eb56b"}},{"term":"jalapeno","row":{"id":"4ab1e2fe-fce2-4679-900a-9d7899b13206","text":"green (general)","signature":"jalapeno => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"169bf83e","ingredient_processed_id":"2a11033b","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"81ed094a-87cb-4ab4-8c1d-c2ba08fb62e4"}},{"term":"poblano chile","row":{"id":"5439baae-d153-4f31-90b2-1a5db2cd9949","text":"green (general)","signature":"poblano chile => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a4332661","ingredient_processed_id":"6ef07c04","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"b34a4af0-5a85-4da2-aef4-afe32e248676"}},{"term":"chopped pimiento","row":{"id":"ec211c15-b794-4daa-82df-9dac9e127770","text":"green (general)","signature":"chopped pimiento => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"eaf11173","ingredient_processed_id":"f7b449d3","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"1b9e37c0-b41a-46a2-a409-fd9a48155883"}},{"term":"new mexico chile powder","row":{"id":"9cd51670-4837-4e76-8b85-eafe4683c9ce","text":"green (general)","signature":"new mexico chile powder => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"1e255692","ingredient_processed_id":"5ae8fb03","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"fec1e55d-d34a-4828-b012-1dfc6acca46e"}},{"term":"chipotle chile in adobo","row":{"id":"e0b22bad-c746-47e9-a122-47828bffdbf4","text":"green (general)","signature":"chipotle chile in adobo => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"92d2c07b","ingredient_processed_id":"4a4a1f60","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"7c591f73-b6d5-44a2-84f8-1315cb004642"}},{"term":"hot sauce","row":{"id":"9dc17b2d-43f3-421e-a647-db3058691ba2","text":"green (general)","signature":"hot sauce => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0281e301","ingredient_processed_id":"7ae1d608","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"a3fd9599-7b01-44a6-a7ae-d0c32f1216a7"}},{"term":"salsa","row":{"id":"50bae644-9d27-47f4-84ae-e23f55c4675b","text":"green (general)","signature":"salsa => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"286519bb","ingredient_processed_id":"f66601c5","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"fd077f75-b37e-46ef-8954-4513110c487a"}}].concat([{"term":"onion","row":{"id":"3fbdd572-3ec3-4e81-b021-b5ba96352800","text":"green (general)","signature":"onion => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8dfa5678","ingredient_processed_id":"e4be9e48","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"8a5cca26-2ff5-4ab5-b38a-d57bc0b1dfc3"}},{"term":"onion","row":{"id":"7d796b5a-5ded-4f01-b3b1-83c258c8b57a","text":"jar (general)","signature":"onion => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8dfa5678","ingredient_processed_id":"e4be9e48","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"8a5cca26-2ff5-4ab5-b38a-d57bc0b1dfc3"}},{"term":"Egg","row":{"id":"f5b5c77c-d0db-40b9-a251-15630425c922","text":"green (general)","signature":"egg => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"524d516f","ingredient_processed_id":"2dbf409b","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"a793d90f-5cba-4d13-a771-479c4a541572"}},{"term":"Baking powder","row":{"id":"ff85621c-9486-402f-a3ac-497e62ee5a21","text":"water (baking)","signature":"baking powder => water | context:baking","context":"baking","components":[{"item":"water"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"38a1fb93","ingredient_processed_id":"d4dd4388","substitution_original_id":"58033b08","substitution_processed_id":"7f325772"}],"ingredientId":"62630a76-e9ad-4a3b-bc95-bd37f46f6123"}}]).concat([{"term":"harissa","row":{"id":"dd9a54ee-f568-46bf-a8c2-6b4c9ae2fd4d","ingredientId":"0d72cdb0-da55-42e9-a86a-5d7413e88822","text":"jar (general)","signature":"harissa => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7c8fbc64","ingredient_processed_id":"f8f751ba","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"salt","row":{"id":"26e4a5af-1a81-4bd5-86cb-3ca561223ab8","ingredientId":"ecedec91-9de9-44d2-b273-d98780dffb5c","text":"jar (general)","signature":"salt => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"305e275e","ingredient_processed_id":"31c14cda","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"shortening","row":{"id":"e8a85a36-f2df-498d-a780-5c51894ecad6","ingredientId":"4898c252-c9a8-4169-a08d-f8d12d99837a","text":"jar (baking)","signature":"shortening => jar | context:baking","context":"baking","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"271256ec","ingredient_processed_id":"58a85a76","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"chopped tomato","row":{"id":"9026c35c-1003-499e-afd5-77101049f761","ingredientId":"a0f37efa-b15e-4d29-aa33-ca10422390cc","text":"jar (general)","signature":"chopped tomato => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c509b7c6","ingredient_processed_id":"76406413","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"garlic clove","row":{"id":"09e86828-0c2e-4f87-97ea-73339d07f5ef","ingredientId":"c6401245-4637-41e4-aef5-953981ccf841","text":"jar (seasoning)","signature":"garlic clove => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5d1ee7eb","ingredient_processed_id":"de83450f","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"pasta sauce","row":{"id":"7b94a3d0-f513-4869-a2b3-b61e928f68e5","ingredientId":"ae4ec6fd-b56d-484c-9bae-34f8b1d99f56","text":"jar (general)","signature":"pasta sauce => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c6e7faca","ingredient_processed_id":"4ae37d13","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"spaghetti sauce","row":{"id":"df4888f0-1441-4c12-ad30-af7dace4f598","ingredientId":"a97dbeab-5a41-4bf0-93d5-4a620ff2ca50","text":"jar (general)","signature":"spaghetti sauce => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"06a2bfae","ingredient_processed_id":"f106e75f","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"tomato soup","row":{"id":"6a440bcd-186b-4f1a-897d-fb3cb103c292","ingredientId":"30016701-49f1-4d82-8291-d11048658b80","text":"jar (general)","signature":"tomato soup => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"1a622ad1","ingredient_processed_id":"18183746","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"chicken broth with roasted garlic","row":{"id":"42033e71-2014-4e2a-ab0e-52d385b4e470","text":"jar (general)","signature":"chicken broth with roasted garlic => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0a02f498","ingredient_processed_id":"456ff9ab","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"f30b7593-d142-4867-ad81-fc2326d1ec05"}},{"term":"garlic salt","row":{"id":"5ba13e3d-7b04-4de0-85df-0ffe5e2c40e6","text":"jar (general)","signature":"garlic salt => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b1b8042c","ingredient_processed_id":"e4f0f7e8","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"f217b8f6-1017-46ae-a032-c5a85ce8a23b"}},{"term":"red pepper","row":{"id":"da86626d-cc88-49fd-ae12-47647f229ace","text":"jar (seasoning)","signature":"red pepper => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c4cbfb80","ingredient_processed_id":"5ee1e371","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"8a02d144-9388-43bd-8160-1c2e52b0d808"}},{"term":"dried parsley","row":{"id":"0dc7c20f-c1d9-4895-9e27-a23f07d56063","text":"jar (seasoning)","signature":"dried parsley => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4f51a785","ingredient_processed_id":"155448d9","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"9ceda21d-a3a6-498e-88b4-4632ce5bbded"}},{"term":"pickling cucumber","row":{"id":"81501bb1-126c-40ec-ab20-0e284a262b68","text":"jar (general)","signature":"pickling cucumber => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2e5583b2","ingredient_processed_id":"c88a2c4c","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"e53f4498-99c6-4f35-b674-a24da9394ed1"}},{"term":"dried beef","row":{"id":"a200da3d-9921-4a20-a213-f2bd97d43da5","text":"jar (general)","signature":"dried beef => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"39fbbe3d","ingredient_processed_id":"e2c4f86e","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"10f6966b-6c5b-45ad-88cb-5a5291832f5c"}},{"term":"artichoke bottom","row":{"id":"d50a5aac-9837-48d9-a0ef-0fec1f62a0fd","text":"jar (general)","signature":"artichoke bottom => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4ecf44bf","ingredient_processed_id":"fe0bde27","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"58931866-2397-418a-a761-b5515923adf5"}},{"term":"bacon bit","row":{"id":"29b86e14-087e-446d-88a7-7931ca67a3e3","text":"jar (general)","signature":"bacon bit => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"767544c8","ingredient_processed_id":"9272cf6f","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"072cc950-419c-4500-939a-f25264da1019"}},{"term":"cream cheese frosting","row":{"id":"66be9a48-f503-48f1-854f-b64bf3091208","text":"jar (dairy)","signature":"cream cheese frosting => jar | context:dairy","context":"dairy","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7caa3cfb","ingredient_processed_id":"30ae6837","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"25b3505d-2633-44fc-9fcc-60ef922986b2"}},{"term":"dry active yeast","row":{"id":"42c8a248-526d-4949-8e20-e7a9aaa4f088","text":"jar (baking)","signature":"dry active yeast => jar | context:baking","context":"baking","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ae7b2621","ingredient_processed_id":"0ac2f42b","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"ad243727-3b1c-4e69-9b2f-2c3cc2e0d105"}},{"term":"fudge cake mix","row":{"id":"7a7631fa-e333-41f2-ad6d-c95734e9f9cb","text":"jar (general)","signature":"fudge cake mix => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8be9d04d","ingredient_processed_id":"64226cde","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"f9972aa7-6ebd-4638-863a-3ba6a2ad7b80"}},{"term":"giardiniera","row":{"id":"374dc3b8-8251-48aa-a468-5528c7b20609","text":"jar (general)","signature":"giardiniera => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a4f1e586","ingredient_processed_id":"c827e531","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"d9685da1-3bc8-4a9e-ad2e-a0c19a7e5b23"}},{"term":"green chili pepper","row":{"id":"7671d3c0-1afa-4a6b-8e76-b8c1996dff63","text":"jar (seasoning)","signature":"green chili pepper => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b09534b9","ingredient_processed_id":"189a6b63","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"b929f8bd-90a2-4153-8447-663a9043c01d"}},{"term":"instant coffee crystal","row":{"id":"c3c71e03-19e4-43f4-8f54-45d36904df63","text":"jar (general)","signature":"instant coffee crystal => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"616f7db5","ingredient_processed_id":"5ae8fb03","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"9e4c2d13-c853-4e21-82f4-06ac309bdd7a"}},{"term":"marinated artichoke","row":{"id":"2bafe44c-21fb-4575-9bb9-980f3a37e2c2","text":"jar (general)","signature":"marinated artichoke => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"97beeec6","ingredient_processed_id":"fe0bde27","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"deeaabed-5d44-4cce-a5b6-18b71bd1c7fc"}},{"term":"marinated artichoke heart","row":{"id":"d6d6620d-6c15-4e44-999c-a714ace55370","text":"jar (general)","signature":"marinated artichoke heart => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0163237f","ingredient_processed_id":"fe0bde27","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"f8971d6e-6622-47df-bdc7-0d8e530aa7bf"}},{"term":"mushroom gravy mix","row":{"id":"c4a352ff-b1a5-448c-947e-305cbc4e32ae","text":"jar (general)","signature":"mushroom gravy mix => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8ec2f06e","ingredient_processed_id":"b229baca","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"62524135-6914-4e8e-987a-814c224a6fdd"}},{"term":"pasta sauce with mushroom","row":{"id":"640e3568-0a12-4314-b7cd-6bccde43f860","text":"jar (general)","signature":"pasta sauce with mushroom => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7619a5c3","ingredient_processed_id":"ef04180a","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"d1cfdcc9-d886-48b0-89c3-22ceb669708a"}},{"term":"plum tomato","row":{"id":"7c793455-38d2-4695-b66d-3ddb08888c3b","text":"jar (general)","signature":"plum tomato => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3903ae14","ingredient_processed_id":"22dee12f","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"0f379d23-f12e-4c22-ac4f-248ad6cbb13b"}},{"term":"romaine lettuce heart","row":{"id":"92ef981e-bd28-4b54-bd9e-eda8f4574d9a","text":"jar (general)","signature":"romaine lettuce heart => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"fd155e3f","ingredient_processed_id":"416a67db","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"a76739fc-5c17-49e8-820a-36eb5f755487"}},{"term":"sliced mushroom","row":{"id":"01cc1b8a-ccb2-4692-bde2-6a0ee0777b85","text":"jar (general)","signature":"sliced mushroom => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3afb233e","ingredient_processed_id":"6d4cbdf4","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"3046d6f0-c246-42f8-bef6-14aa114e5d1d"}},{"term":"sweet italian turkey sausage","row":{"id":"5c5305ee-f81f-42c5-864a-4a1d1898c210","text":"jar (seasoning)","signature":"sweet italian turkey sausage => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ac860e1f","ingredient_processed_id":"b33d6720","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"9c46bfda-f50c-40ad-8ed7-ace0f81ab42f"}},{"term":"tomato sauce with onion","row":{"id":"15639eb2-1d18-411e-873c-59f7073778f9","text":"jar (general)","signature":"tomato sauce with onion => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b5ba06f6","ingredient_processed_id":"b9dd7860","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"184e7b0b-a00e-452a-a28e-ae74416b0002"}},{"term":"whole mushroom","row":{"id":"5b4b1a3b-1eff-49f3-8d1f-c95cddbd98ac","text":"jar (general)","signature":"whole mushroom => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"af1a18f7","ingredient_processed_id":"6d4cbdf4","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"4fbe9bba-03b1-4241-a3ac-4572855163d7"}}]).concat([{"term":"garlic powder","row":{"id":"adf97565-0f89-4c64-854f-d8207e9b83ca","ingredientId":"7e93fd8b-dcfd-4573-a292-ec2d48b29347","text":"jar (general)","context":"general","signature":"garlic powder => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c4973ff6","ingredient_processed_id":"9c32c00e","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"mushroom","row":{"id":"2f74f3a0-50ff-4d7f-88e8-eb9db703dc52","ingredientId":"f53c548e-77d7-45b0-bafa-5b28e072141b","text":"jar (general)","context":"general","signature":"mushroom => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"550792d3","ingredient_processed_id":"6d4cbdf4","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"sweet italian turkey sausage","row":{"id":"8a79f871-3e87-444c-982b-8f4b80924662","ingredientId":"14ad1fdf-0b17-4889-b414-9cbeab439179","text":"jar (seasoning)","context":"seasoning","signature":"sweet italian turkey sausage => jar | context:seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ac860e1f","ingredient_processed_id":"b33d6720","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"tomato","row":{"id":"0d109df9-8de0-4010-b76c-998d1909fce6","ingredientId":"a2d84899-352d-4627-9ea9-5c3cdc01d5b0","text":"jar (general)","context":"general","signature":"tomato => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"40c3ffa2","ingredient_processed_id":"b9dd7860","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"tomato","row":{"id":"22fdadba-0fad-4425-b480-000e9b8e3d8c","ingredientId":"f923b8b9-5dec-4ec3-a57e-fb9b4c18e869","text":"jar (general)","context":"general","signature":"tomato => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"40c3ffa2","ingredient_processed_id":"b9dd7860","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"tomato sauce with onion","row":{"id":"6ec36d34-c36c-4784-acaa-b47a448d63d9","ingredientId":"0a220767-036e-4d46-b7cf-2d7de5ec833f","text":"jar (general)","context":"general","signature":"tomato sauce with onion => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b5ba06f6","ingredient_processed_id":"b9dd7860","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"tomato soup","row":{"id":"9cea276f-2fe3-4404-8c8c-41b87d086095","ingredientId":"60e373bc-e4d0-4ca6-b220-2a4e27dc9250","text":"jar (general)","context":"general","signature":"tomato soup => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"1a622ad1","ingredient_processed_id":"18183746","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}},{"term":"whole mushroom","row":{"id":"81b5a8ea-28bd-4a5f-a520-2cab73c6e96b","ingredientId":"7558b120-5b30-448b-96ac-4d1e5466b973","text":"jar (general)","context":"general","signature":"whole mushroom => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"af1a18f7","ingredient_processed_id":"6d4cbdf4","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]}}]);
    const owners = [...new Map(imports.map(({term,row})=>[row.ingredientId,term])).entries()];
    const ownerIds = [...owners.map(([id])=>id),"reviewed-color-control-owner"];
    const kept = (term:string)=>owners.filter(([,q])=>q===term).map(([id])=>id+"-food").sort();
    const terms = [...new Set(owners.map(([,q])=>q))];
    try {
      for (const [id,term] of owners) {
        await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES($1,$2)",[id,term]);
        await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES($1,$2,$3)",[id+"-food",id,"green chile fixture "+id]);
      }
      await client.query("INSERT INTO substitution_ingredients(id,ingredient) VALUES('reviewed-color-control-owner','authored mixed peppers fixture')");
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES('reviewed-color-control-card','reviewed-color-control-owner','green (general)')");
      for (const {row} of imports) {
        await client.query("INSERT INTO substitutions(id,ingredient_id,text,signature,context,ratio,components,provenance) VALUES($1,$2,$3,$4,$5,'',$6::jsonb,$7::jsonb)",
          [row.id,row.ingredientId,row.text,row.signature,row.context,JSON.stringify(row.components),JSON.stringify(row.provenance)]);
      }
      for (const term of terms) {
        assert.deepEqual((await lookup(term)).direct.map(c=>c.id).sort(),kept(term),term);
        assert.deepEqual((await search(pageParams(term))).direct.map(c=>c.id).sort(),kept(term));
        assert.ok((await lookup(term)).direct.every(c=>c.text.startsWith("green chile fixture")));
        const response=await fetch(legacyUrl+"?"+new URLSearchParams({ingredient:term}));
        assert.equal(response.status,200);
        const legacyIds = (await response.json() as {items:{id:string}[]}).items.map(c=>c.id).sort();
        // The legacy endpoint selects one exact owner; Cook combines exact owners.
        assert.equal(legacyIds.length, 1, term);
        assert.ok(kept(term).includes(legacyIds[0]), term);
      }
      assert.deepEqual((await lookup("jalapeños")).direct, (await lookup("jalapeno")).direct);
      assert.deepEqual((await lookup("eggs")).direct, (await lookup("egg")).direct);
      const bakingOwner = imports.find(({term})=>term==="Baking powder")!.row.ingredientId;
      await client.query(
        "INSERT INTO substitutions(id,ingredient_id,text,components) VALUES('baking-compound-control',$1,'Measured leavener plus water fixture',$2::jsonb)",
        [bakingOwner, JSON.stringify([{item:"fixture leavener",amount:1,unit:"tsp"},{item:"water",amount:1,unit:"tbsp"}])]);
      assert.ok((await lookup("baking powder")).direct.some(c=>c.id==="baking-compound-control"));
      const onionOwner = imports.find(({term})=>term==="onion")!.row.ingredientId;
      await client.query("INSERT INTO substitutions(id,ingredient_id,text) VALUES('onion-jarred-control',$1,'jarred onion fixture'),('onion-green-control',$1,'green onion fixture')",[onionOwner]);
      assert.ok((await lookup("onion")).direct.some(c=>c.id==="onion-jarred-control"));
      assert.ok((await lookup("onion")).direct.some(c=>c.id==="onion-green-control"));
      // Some live owners had no named alternatives behind the packaging fragment.
      for (const term of ["artichoke bottom","dry active yeast","mushroom gravy mix","pasta sauce with mushroom","romaine lettuce heart","whole mushroom"]) {
        for (const id of kept(term)) await client.query("DELETE FROM substitutions WHERE id=$1", [id]);
        const exhausted = await search(pageParams(term));
        assert.equal(exhausted.ingredient?.toLowerCase(), term);
        assert.deepEqual(exhausted.direct, []);
        assert.equal(exhausted.directPage?.nextCursor ?? null, null);
      }
      const jarReverse = (await lookup("jar")).related.map(c => c.id);
      for (const { row } of imports.filter(({ row }) => row.components[0].item === "jar")) {
        assert.ok(!jarReverse.includes(row.id), row.id);
      }
      const reverse=(await lookup("green")).related.map(c=>c.id);
      assert.ok(reverse.includes("reviewed-color-control-card"));
      for (const {row,term} of imports) {
        assert.ok(!reverse.includes(row.id));
        assert.equal((await client.query("SELECT id FROM substitutions WHERE id=$1",[row.id])).rows.length,1);
        await client.query("UPDATE substitutions SET method=$2::jsonb WHERE id=$1",[row.id,JSON.stringify({action:"Later authored fixture"})]);
        assert.ok((await lookup(term)).direct.some(c=>c.id===row.id),row.id);
        // Restore each fixture before testing the next copy in its deduplication group.
        await client.query("UPDATE substitutions SET method='{}'::jsonb WHERE id=$1",[row.id]);
      }
    } finally {
      for(const id of ownerIds) {
        await client.query("DELETE FROM substitutions WHERE ingredient_id=$1",[id]);
        await client.query("DELETE FROM substitution_ingredients WHERE id=$1",[id]);
      }
    }
  }
});

test("paged Cook promotes whole-word Related matches without changing eligible rows or older clients", {
  skip: localUrl ? false : "Set CHE13_POSTGRES_URL to the local ChefSire test database.",
}, async (t) => {
  const url = new URL(localUrl!);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.pathname === "/chef_substitution_test");
  const client = new pg.Client({ connectionString: localUrl });
  await client.connect();
  t.after(() => client.end());
  await client.query(`
    CREATE TEMP TABLE substitution_ingredients (id text PRIMARY KEY, ingredient text NOT NULL, aliases jsonb NOT NULL DEFAULT '[]');
    CREATE TEMP TABLE substitutions (
      id text PRIMARY KEY, ingredient_id text NOT NULL, text text NOT NULL, components jsonb NOT NULL DEFAULT '[]',
      method jsonb NOT NULL DEFAULT '{}', ratio text, context text, signature text NOT NULL DEFAULT '',
      diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]', provenance jsonb NOT NULL DEFAULT '[]', variants jsonb NOT NULL DEFAULT '[]'
    );
    INSERT INTO substitution_ingredients (id, ingredient) VALUES ('rum','Rum'), ('related','Fixture source');
    INSERT INTO substitutions (id, ingredient_id, text, diet_tags)
      SELECT 'noise-' || n, 'related', 'A crumb item ' || lpad(n::text, 4, '0'), '["vegan"]'::jsonb
      FROM generate_series(1, 120) n;
    INSERT INTO substitutions (id, ingredient_id, text, diet_tags) VALUES
      ('direct','rum','Direct fixture','[]'),
      ('strong-first','related','Z (Rum), aged','[]'),
      ('strong-second','related','Z (Rum) distillate','["vegan"]'),
      ('inside-number','related','M rum2 item','["vegan"]'),
      ('inside-underscore','related','M x_rum item','["vegan"]'),
      ('inside-accent','related','M érum item','["vegan"]'),
      ('combined-after','related',U&'M rum\\0301 item','["vegan"]'),
      ('combined-before','related',U&'M \\0301rum item','["vegan"]'),
      ('unrelated-control','related','Ordinary sauce','["vegan"]');
  `);
  const app = express();
  app.get("/api/substitutions", (req, res, next) =>
    findCookSwaps(drizzle(client) as unknown as Parameters<typeof findCookSwaps>[0], req, res).catch(next));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const lookup = async (options: Record<string, string> = {}, expected = 200) => {
    const params = new URLSearchParams({ q: "rum", view: "cook", directPages: "1", ...options });
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/substitutions?${params}`);
    assert.equal(response.status, expected, await response.clone().text());
    return response.json();
  };
  const legacy = await lookup();
  const noise = Array.from({length:120}, (_,i) => "noise-" + (i+1));
  const weak = [...noise, "inside-number", "inside-underscore", "inside-accent", "combined-after", "combined-before"];
  assert.deepEqual(legacy.related.map((row: Row) => row.id), noise.slice(0,24));
  for (const diet of ["", "vegan"]) {
    const params = { relatedPages: "1", ...(diet ? { diet } : {}) };
    const first = await lookup(params);
    assert.deepEqual(first.direct, diet ? [] : legacy.direct);
    assert.deepEqual(first.directPage, legacy.directPage);
    const expectedFirst = diet ? ["strong-second"] : ["strong-first", "strong-second"];
    const ids = first.related.map((row: Row) => row.id);
    assert.deepEqual(ids.slice(0, expectedFirst.length).sort(), expectedFirst);
    assert.deepEqual(ids.slice(expectedFirst.length), noise.slice(0, 24 - expectedFirst.length));
    let next = first.relatedPage.nextCursor;
    assert.match(next, /^r\./);
    let pages = 1;
    while (next) {
      const continuation = await lookup({ ...params, relatedCursor: next });
      assert.deepEqual(Object.keys(continuation).sort(), ["related", "relatedPage"]);
      ids.push(...continuation.related.map((row: Row) => row.id));
      next = continuation.relatedPage.nextCursor;
      assert.equal(continuation.relatedPage.limited, false);
      assert.ok(++pages <= 6);
    }
    assert.deepEqual(ids.slice().sort(), [...weak, ...expectedFirst].sort());
    assert.deepEqual(ids.filter((id: string) => id.startsWith("noise-")), noise);
    if (!diet) {
      await client.query(`INSERT INTO substitutions(id, ingredient_id, text, ratio) VALUES ('new','related','Rum fixture','1:1')`);
      const stale = await lookup({ ...params, relatedCursor: first.relatedPage.nextCursor }, 409);
      assert.equal(stale.error, "Related matches changed. Restart the search.");
      const refreshed = await lookup(params);
      assert.equal(refreshed.related[0].id, "new");
      await client.query("DELETE FROM substitutions WHERE id='new'");
    }
  }
});

test("public substitution search withholds the reviewed bitter-almond recommendation by row ID", {
  skip: localUrl ? false : "Set CHE13_POSTGRES_URL to the local ChefSire test database.",
}, async (t) => {
  const hiddenId = "eb390262-24fd-49e3-9399-224a3b5ee7b5";
  const url = new URL(localUrl!);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.pathname === "/chef_substitution_test");
  const client = new pg.Client({ connectionString: localUrl });
  await client.connect();
  t.after(() => client.end());
  await client.query(`
    CREATE TEMP TABLE substitution_ingredients (id text PRIMARY KEY, ingredient text NOT NULL, aliases jsonb NOT NULL DEFAULT '[]');
    CREATE TEMP TABLE substitutions (
      id text PRIMARY KEY, ingredient_id text NOT NULL, text text NOT NULL, components jsonb NOT NULL DEFAULT '[]',
      method jsonb NOT NULL DEFAULT '{}', ratio text, context text, signature text NOT NULL DEFAULT '',
      diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]',
      provenance jsonb NOT NULL DEFAULT '[]', variants jsonb NOT NULL DEFAULT '[]'
    );
    INSERT INTO substitution_ingredients(id, ingredient) VALUES ('kernel', 'apricot kernel'), ('sweet-almond', 'sweet almond');
    INSERT INTO substitutions(id, ingredient_id, text) VALUES
      ('${hiddenId}', 'kernel', 'blanched or roasted bitter almonds'),
      ('neighbor', 'kernel', 'Fixture neighbor'),
      ('unrelated', 'sweet-almond', 'Fixture sweet almond alternative');
  `);
  const app = express();
  app.get("/api/substitutions", (req, res, next) =>
    findSubstitutions(drizzle(client) as unknown as Parameters<typeof findSubstitutions>[0], req, res).catch(next));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const lookup = async (options: Record<string, string>) => {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/substitutions?${new URLSearchParams(options)}`);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  const cook = await lookup({ q: "apricot kernel", view: "cook", directPages: "1" });
  assert.deepEqual(cook.direct.map((row: Row) => row.id), ["neighbor"]);
  const related = await lookup({ q: "bitter almond", view: "cook", relatedPages: "1" });
  assert.ok(!related.related.some((row: Row) => row.id === hiddenId));
  const legacy = await lookup({ q: "apricot kernel" });
  assert.equal(legacy.total, 1);
  assert.deepEqual(legacy.items.map((row: Row) => row.id), ["neighbor"]);
  const sweet = await lookup({ q: "sweet almond", view: "cook" });
  assert.deepEqual(sweet.direct.map((row: Row) => row.id), ["unrelated"]);
});

// Stored aliases supplement only otherwise-unresolved Cook lookups. They are
// exact catalog identities, not search expansion, and never override a literal.
const storedAliasFixtureSql = `
  CREATE TEMP TABLE substitution_ingredients (id text PRIMARY KEY, ingredient text NOT NULL, aliases jsonb NOT NULL DEFAULT '[]');
  CREATE TEMP TABLE substitutions (
    id text PRIMARY KEY, ingredient_id text NOT NULL, text text NOT NULL, components jsonb NOT NULL DEFAULT '[]',
    method jsonb NOT NULL DEFAULT '{}', ratio text, context text, signature text NOT NULL DEFAULT '',
    diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]', provenance jsonb NOT NULL DEFAULT '[]',
    variants jsonb NOT NULL DEFAULT '[]'
  );
  INSERT INTO substitution_ingredients(id, ingredient, aliases) VALUES
    ('alias-owner','canonword','["  aliasword  ","ALIASWORD","ＡＬＩＡＳＷＯＲＤ","Café hint",123,null,{"value":"object hint"},["nested alias"]]'),
    ('canonical','Exact prime','[]'), ('empty','Empty exact','[]'),
    ('hijack','wrong owner','["exact prime","empty exact","poblano peppers","fettuccine noodles","courgette","nfkc taken"]'),
    ('literal','poblano pepper','[]'), ('courgette','courgette','[]'), ('zucchini','zucchini','[]'),
    ('ambiguous-a','ambiguous source a','["double hint","mixed hint"]'),
    ('ambiguous-b','ambiguous source b','["double hint"]'),
    ('paired-a','paired owner','["paired hint","mixed hint"]'), ('paired-b','ＰＡＩＲＥＤ  owner','[]'),
    ('canonical-nfkc','ＮＦＫＣ taken','[]'),
    ('malformed-object','object alias owner','{"value":"object alias"}'),
    ('malformed-string','string alias owner','"string alias"'),
    ('malformed-null','null alias owner','null'),
    ('expanding','long alias owner',jsonb_build_array(repeat('ﬃ',30))),
    ('related','Reverse source','[]'), ('other','Other source','[]');
  INSERT INTO substitutions(id, ingredient_id, text, ratio, diet_tags)
    SELECT 'alias-' || lpad(n::text,2,'0'),'alias-owner','Fixture swap ' || lpad(n::text,2,'0'),NULL,
      CASE WHEN n%3=0 THEN '["vegan"]'::jsonb ELSE '[]'::jsonb END
    FROM generate_series(1,30) n;
  INSERT INTO substitutions(id, ingredient_id, text, ratio, diet_tags) VALUES
    ('alias-duplicate','alias-owner','Fixture swap 01',NULL,'[]'),
    ('alias-own-name','alias-owner','aliasword','1:1','[]'),
    ('1eb841a6-0fc0-4ccb-947f-991cc6f1939f','alias-owner','Guarded direct fixture',NULL,'[]'),
    ('a7748863-ac2f-423e-8e0b-424c69c1b722','related','aliasword guarded reverse',NULL,'[]'),
    ('canonical-direct','canonical','Canonical fixture',NULL,'[]'),
    ('wrong-direct','hijack','Wrong fixture',NULL,'["vegan"]'),
    ('literal-direct','literal','Literal fixture',NULL,'[]'),
    ('courgette-direct','courgette','Courgette fixture',NULL,'[]'),
    ('zucchini-direct','zucchini','Zucchini fixture',NULL,'["vegan"]'),
    ('ambiguous-a-direct','ambiguous-a','Ambiguous fixture A',NULL,'[]'),
    ('ambiguous-b-direct','ambiguous-b','Ambiguous fixture B',NULL,'[]'),
    ('paired-a-direct','paired-a','Paired fixture A',NULL,'[]'),
    ('paired-b-direct','paired-b','Paired fixture B',NULL,'[]'),
    ('canonical-nfkc-direct','canonical-nfkc','Canonical NFKC fixture',NULL,'[]'),
    ('malformed-object-direct','malformed-object','Malformed object fixture',NULL,'[]'),
    ('malformed-string-direct','malformed-string','Malformed string fixture',NULL,'[]'),
    ('malformed-null-direct','malformed-null','Malformed null fixture',NULL,'[]'),
    ('expanding-direct','expanding','Long alias fixture',NULL,'[]'),
    ('raw-weak','related','aliaswordish canonword','1:1','[]'),
    ('raw-exact','related','aliasword',NULL,'[]'),
    ('canonical-only','other','canonword',NULL,'[]');
  INSERT INTO substitutions(id, ingredient_id, text)
    SELECT 'reverse-page-' || n,'related','aliasword reverse ' || n FROM generate_series(1,26) n;
`;

async function checkStoredAliasFixture(
  execute: (sql: string) => Promise<unknown>,
  lookup: (params: Record<string, string>, status?: number) => Promise<any>,
) {
  await execute(storedAliasFixtureSql);
  const cook = (q: string, extra: Record<string, string> = {}, status = 200) =>
    lookup({ q, view: "cook", directPages: "1", relatedPages: "1", ...extra }, status);
  const ids = (rows: Row[]) => rows.map(row => row.id);
  const direct = await cook("aliasword");
  assert.equal(direct.ingredient, "canonword");
  assert.equal(direct.direct.length, 24);
  assert.ok(direct.directPage.nextCursor);
  assert.equal(direct.directPage.limited, false);
  assert.ok(!ids(direct.direct).includes("1eb841a6-0fc0-4ccb-947f-991cc6f1939f"));
  const next = await cook("aliasword", { directCursor: direct.directPage.nextCursor });
  const allIds = [...ids(direct.direct), ...ids(next.direct)];
  assert.equal(new Set(allIds).size, 31);
  assert.equal(allIds.length, 31); // 30 fixtures, one own-name row, one duplicate collapsed.
  assert.equal(next.directPage.nextCursor, null);
  assert.ok(!allIds.includes("1eb841a6-0fc0-4ccb-947f-991cc6f1939f"));
  assert.ok(allIds.includes("alias-own-name"));
  const unicode = await cook("  CAFE\u0301  HINT  ");
  assert.equal(unicode.ingredient, "canonword");
  assert.deepEqual(ids(unicode.direct), ids(direct.direct));
  const fullwidth = await cook("ＡＬＩＡＳＷＯＲＤ");
  assert.deepEqual(ids(fullwidth.direct), ids(direct.direct));
  const vegan = await cook("aliasword", { diet: "vegan" });
  assert.equal(vegan.ingredient, "canonword");
  assert.equal(vegan.direct.length, 10);
  assert.equal(vegan.directPage.nextCursor, null);

  for (const q of ["dried aliasword", "aliasword oil", "nested alias", "object hint", "123", "object alias", "string alias", "double hint", "mixed hint", "paired hint", "nfkc taken", "ﬃ".repeat(30)]) {
    const page = await cook(q);
    assert.equal(page.ingredient, null, q);
    assert.deepEqual(page.direct, [], q);
  }
  assert.deepEqual(ids((await cook("exact prime")).direct), ["canonical-direct"]);
  const canonicalDiet = await cook("exact prime", { diet: "vegan" });
  assert.equal(canonicalDiet.ingredient, "Exact prime");
  assert.deepEqual(canonicalDiet.direct, []);
  const empty = await cook("empty exact");
  assert.equal(empty.ingredient, "Empty exact");
  assert.deepEqual(empty.direct, []);
  assert.deepEqual(ids((await cook("poblano peppers")).direct), ["literal-direct"]);
  const missingLiteral = await cook("fettuccine noodles");
  assert.equal(missingLiteral.ingredient, null);
  assert.deepEqual(missingLiteral.direct, []);
  assert.deepEqual(ids((await cook("courgette")).direct), ["courgette-direct"]);
  assert.deepEqual((await cook("courgette", { diet: "vegan" })).direct, []);
  // Raw related eligibility AND whole-word ranking are unchanged by stored alias.
  assert.ok(ids(direct.related).includes("raw-exact"));
  assert.ok(!ids(direct.related).includes("raw-weak")); // weak match sorts after 27 whole matches
  const relatedNext = await cook("aliasword", { relatedCursor: direct.relatedPage.nextCursor });
  const relatedIds = [...ids(direct.related), ...ids(relatedNext.related)];
  assert.equal(relatedIds.length, 28);
  assert.equal(new Set(relatedIds).size, 28);
  assert.equal(relatedIds.at(-1), "raw-weak");
  for (const id of ["canonical-only","alias-own-name","a7748863-ac2f-423e-8e0b-424c69c1b722"]) assert.ok(!relatedIds.includes(id));
  const legacy = await lookup({ q: "aliasword" });
  assert.ok(!legacy.items.some((row: Row) => row.id === "alias-01"));
  assert.ok(!legacy.items.some((row: Row) => row.id === "a7748863-ac2f-423e-8e0b-424c69c1b722"));
  // Changes in the same exact owner invalidate both page cursors rather than
  // silently accepting a page belonging to an earlier view of the catalog.
  await execute("UPDATE substitutions SET ratio='2:1' WHERE id='alias-own-name'");
  await cook("aliasword", { directCursor: direct.directPage.nextCursor }, 409);
  await execute("UPDATE substitutions SET ratio='3:1' WHERE id='raw-exact'");
  await cook("aliasword", { relatedCursor: direct.relatedPage.nextCursor }, 409);
}

test("Cook stored alias fallback is exact, unique, last-resort and does not expand reverse matches", {
  skip: localUrl ? false : "Set CHE13_POSTGRES_URL to the local ChefSire test database.",
}, async t => {
  const url = new URL(localUrl!);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.pathname === "/chef_substitution_test",
    "only the isolated local fixture DB is allowed");
  const client = new pg.Client({ connectionString: localUrl });
  await client.connect();
  t.after(() => client.end());
  const app = express();
  app.get("/api/substitutions", (req, res, next) =>
    findSubstitutions(drizzle(client) as unknown as Parameters<typeof findSubstitutions>[0], req, res).catch(next));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const lookup = async (options: Record<string, string>, status = 200) => {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/substitutions?${new URLSearchParams(options)}`);
    assert.equal(response.status, status, await response.clone().text());
    return response.json();
  };
  await checkStoredAliasFixture(sql => client.query(sql), lookup);
});
