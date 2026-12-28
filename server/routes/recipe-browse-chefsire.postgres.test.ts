/**
 * The Recipes list with the source set to ChefSire and no search term must be a finite list of every recipe the viewer may see.
 *
 * GPT reproduced on production (#1536, 2026-12-26 03:38 ET, read-only): `/api/recipes/random?source=chefsire&count=1` answered three
 * recipes, and `/api/recipes/search?source=chefsire&pageSize=2&offset=2` answered none with `total: 0`. The empty-term branch of
 * `searchRecipes` mixed "up to three random local recipes with pictures" into the provider's page, only on offset 0 and only when
 * at least three of an arbitrary ten had a picture, and with the provider left out that mix was the whole answer.
 *
 * Real HTTP, the real app, real SQL on the production-shaped schema (CS_TEST_PG_URL; skipped otherwise). The provider is stubbed
 * and every call to it recorded: a ChefSire-only answer must make none.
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
  test("ChefSire recipe browse (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "recipe_browse");
  const local = new pg.Pool({ ...scratch.config, max: 4 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@recipe-browse.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));

  // The provider, stubbed: every call is recorded, and it answers one meal so the "all" control can see it.
  const providerCalls: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input?.url ?? String(input);
    if (url.includes("themealdb.com")) {
      providerCalls.push(url);
      const id = String(52000 + providerCalls.length);
      return new Response(JSON.stringify({ meals: [{ idMeal: id, strMeal: `Provider meal ${id}`, strMealThumb: "https://www.themealdb.com/images/media/meals/x.jpg", strCategory: "Beef", strArea: "British", strInstructions: "cook" }] }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const mark = `Zbrw${randomUUID().slice(0, 6)}`;
  const ids: Record<string, string> = {};

  const get = async (path: string, as?: string) => {
    const res = await realFetch(`${base()}${path}`, { headers: as ? testAuthHeader(ids[as]) : {} });
    const body = await res.json();
    assert.equal(res.status, 200, `${path}: ${JSON.stringify(body)}`);
    assert.equal(body.ok, true);
    return body as { total: number; source: string; items: Array<{ id: string; title: string; source: string; imageUrl: string | null }> };
  };
  const browse = (params: Record<string, string>, as?: string) =>
    get(`/api/recipes/search?${new URLSearchParams({ source: "chefsire", ...params })}`, as);
  const random = (count: number, as?: string) => get(`/api/recipes/random?source=chefsire&count=${count}`, as);
  const short = (items: Array<{ title: string }>) => items.map((r) => r.title.replace(`${mark} `, ""));
  const addRecipe = async (title: string, extra: { image?: string | null; cuisine?: string; club?: string; post?: string } = {}) => {
    await local.query(
      `INSERT INTO recipes (title, image_url, cuisine, origin_club_id, post_id, ingredients, instructions) VALUES ($1, $2, $3, $4, $5, '["salt"]'::jsonb, '["stir"]'::jsonb)`,
      [`${mark} ${title}`, extra.image ?? null, extra.cuisine ?? null, extra.club ?? null, extra.post ?? null],
    );
  };

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const name of ["clubowner", "clubmember", "hiddenauthor"]) {
      ids[name] = (await local.query(
        `INSERT INTO users (username, email, display_name, password, is_private) VALUES ($1, $2, $1, 'x', $3) RETURNING id`,
        [`${mark}${name}`, `${mark}${name}@example.com`, name === "hiddenauthor"],
      )).rows[0].id;
    }
    const club = (await local.query(`INSERT INTO clubs (creator_id, name, is_public) VALUES ($1, $2, false) RETURNING id`, [ids.clubowner, `${mark} club`])).rows[0].id;
    await local.query(`INSERT INTO club_memberships (club_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'member')`, [club, ids.clubowner, ids.clubmember]);
    const post = (await local.query(`INSERT INTO posts (user_id, caption, image_url) VALUES ($1, 'p', '/uploads/p.jpg') RETURNING id`, [ids.hiddenauthor])).rows[0].id;
    // The controls: a private club's recipe, and a private account's recipe. Neither may appear for an anonymous visitor.
    await addRecipe("zz private club stew", { image: "/uploads/c.jpg", club });
    await addRecipe("zz private author pie", { image: "/uploads/a.jpg", post });
  });
  test.after(async () => {
    globalThis.fetch = realFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("B1 none visible: an empty, finite answer with total 0 (and no private recipe, no provider call)", async () => {
    const r = await browse({ pageSize: "3", offset: "0" });
    assert.deepEqual(short(r.items), []);
    assert.equal(r.total, 0);
    assert.deepEqual(short((await random(1)).items), []);
  });

  test("B2 one visible recipe with no picture is shown, and random count=1 gives exactly it", async () => {
    await addRecipe("b plain toast");
    const r = await browse({ pageSize: "3", offset: "0" });
    assert.deepEqual(short(r.items), ["b plain toast"], "a recipe without a picture is still a recipe");
    assert.equal(r.total, 1);
    assert.equal(r.items[0].source, "chefsire");
    assert.deepEqual(short((await random(1)).items), ["b plain toast"]);
  });

  test("B3 two visible recipes are both shown: fewer than three is not nothing", async () => {
    await addRecipe("a apple slaw", { image: "/uploads/s.jpg" });
    const r = await browse({ pageSize: "3", offset: "0" });
    assert.deepEqual(short(r.items), ["a apple slaw", "b plain toast"]);
    assert.equal(r.total, 2);
  });

  test("B4 more than a page: pages honour pageSize and offset, do not overlap, follow one order and end", async () => {
    for (const [title, image, cuisine] of [
      ["c curry", "/uploads/1.jpg", "Thai"], ["d dal", null, "Indian"], ["e eggs", null, null],
      ["f fish pie", "/uploads/2.jpg", "British"], ["g gumbo", null, "Cajun"],
    ] as const) await addRecipe(title, { image, cuisine });
    const all = ["a apple slaw", "b plain toast", "c curry", "d dal", "e eggs", "f fish pie", "g gumbo"];
    const pages = [];
    for (const offset of [0, 3, 6, 9]) {
      const r = await browse({ pageSize: "3", offset: String(offset) });
      assert.equal(r.total, 7, `offset ${offset}: the true total`);
      pages.push(short(r.items));
    }
    assert.deepEqual(pages, [all.slice(0, 3), all.slice(3, 6), all.slice(6), []], "each page is the next slice; past the end is empty");
    // The production reproduction's shape: pageSize 2 at offset 2.
    const r = await browse({ pageSize: "2", offset: "2" });
    assert.deepEqual(short(r.items), ["c curry", "d dal"]);
    // The same request twice gives the same page.
    assert.deepEqual(short((await browse({ pageSize: "3", offset: "3" })).items), all.slice(3, 6));
  });

  test("B5 random honours count, gives distinct visible recipes and never a private one", async () => {
    const one = await random(1);
    assert.equal(one.items.length, 1, `count=1 must give one recipe: ${short(one.items)}`);
    const five = short((await random(5)).items);
    assert.equal(five.length, 5);
    assert.equal(new Set(five).size, 5, "no repeats within one sample");
    const many = short((await random(24)).items);
    assert.deepEqual([...many].sort(), ["a apple slaw", "b plain toast", "c curry", "d dal", "e eggs", "f fish pie", "g gumbo"]);
  });

  test("B6 the list is the viewer's: a club member also sees the private club's recipe, in its place", async () => {
    const r = await browse({ pageSize: "24", offset: "0" }, "clubmember");
    assert.equal(r.total, 8);
    assert.deepEqual(short(r.items).at(-1), "zz private club stew");
    assert.ok(!short(r.items).includes("zz private author pie"), "a private account's recipe stays hidden from a non-follower");
    const anon = await browse({ pageSize: "24", offset: "0" });
    assert.equal(anon.total, 7);
    assert.ok(!short(anon.items).some((t) => t.startsWith("zz ")), "no private recipe for an anonymous visitor");
  });

  test("B7 structured filters apply to the finite list, and a diet matches no ChefSire recipe", async () => {
    const thai = await browse({ pageSize: "3", offset: "0", cuisines: "thai,Indian" });
    assert.deepEqual(short(thai.items), ["c curry", "d dal"]);
    assert.equal(thai.total, 2);
    const vegan = await browse({ pageSize: "3", offset: "0", diets: "Vegan" });
    assert.deepEqual(vegan.items, []);
    assert.equal(vegan.total, 0);
  });

  test("B8 none of the ChefSire-only answers above asked the provider anything", () => {
    assert.deepEqual(providerCalls, []);
  });

  test("B9 control: with every source, the empty-term page still asks the provider and mixes ChefSire recipes in (unchanged)", async () => {
    const r = await get(`/api/recipes/search?source=all&pageSize=6&offset=0`);
    assert.ok(providerCalls.length > 0, "the stub is wired, and 'all' still uses the provider");
    assert.ok(r.items.some((item) => item.source === "external"), JSON.stringify(short(r.items)));
    assert.ok(r.items.some((item) => item.source === "chefsire"), "three or more local recipes with pictures exist, so they are mixed in");
  });
}
