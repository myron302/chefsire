/**
 * Autocomplete marks a drink route `exact` only when it is the query's one exact, unambiguous match: the only route the header search
 * opens on Enter without the member choosing it (SearchAutocomplete.tsx). Everything else Enter sends to the typed `/drinks?q=` list.
 *
 * GPT's live QA (#1536, 2026-12-25 17:36 ET): a header search for "tea" went to /drinks/detoxes on Enter. Measured on `main` at
 * 94e32c2e: "tea" is a keyword of BOTH the Caffeinated and the Detoxes hubs (score 6 each), and each has a /tea page (7 each). The client
 * opened the first category in the list, and the tie was broken by the length of the address.
 *
 *  E1  "tea": category suggestions are still offered, and none is exact
 *  E2  a query one route owns is exact on that route alone: a hub by name, a hub by its own keyword, a page by its full name
 *  E3  a query that only starts or partly matches a route is not exact
 *  E4  (GPT on #1536, 2026-12-26 17:37 UTC) a detox juice or tea whose stored name states a health claim is suggested under its display
 *      name, by its stored name or its display name, on its unchanged route; the server's canonical lookup gives the display name and
 *      keeps the stored one for identity; any other drink passes through
 *
 * Real HTTP, the real search router, real SQL (CS_TEST_PG_URL; skipped otherwise), over the generated drink index the server ships.
 */
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { PG_URL, connectLocalPg, ddl, makeCaller } from "../test-support/authz-pg-harness";

if (!PG_URL) {
  test("search drink Enter routing (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const local = await connectLocalPg();
  const schema = await import("../../shared/schema");
  await local.query(`
    DROP TABLE IF EXISTS users, posts, recipes, clubs, club_memberships CASCADE;
    ${ddl(schema.users, "users")};
    ${ddl(schema.posts, "posts")};
    ${ddl(schema.recipes, "recipes")};
    ${ddl(schema.clubs, "clubs")};
    ${ddl(schema.clubMemberships, "club_memberships")};
  `);
  // Outbound recipe and drink providers are not this suite's subject: they answer nothing, so nothing leaves the machine.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
    return new Response(JSON.stringify({ meals: null, drinks: null }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const { default: searchRouter } = await import("./search");
  const app = express();
  app.use("/api/search", searchRouter);
  const server = app.listen(0);
  test.after(async () => { server.close(); globalThis.fetch = realFetch; await local.end(); });
  const call = makeCaller(() => `http://127.0.0.1:${(server.address() as AddressInfo).port}`, () => "");

  const drinksFor = async (q: string) => {
    const res = await call("GET", `/api/search/autocomplete?q=${encodeURIComponent(q)}`);
    assert.equal(res.status, 200, res.text);
    return (res.json.drinks as Array<{ route: string; matchKind: string; exact?: boolean }>).filter((d) => d.matchKind === "category");
  };
  const exactRoutes = async (q: string) => (await drinksFor(q)).filter((d) => d.exact === true).map((d) => d.route);

  test("E1 an ambiguous drink query has category suggestions but no exact route", async () => {
    const tea = await drinksFor("tea");
    const routes = tea.map((d) => d.route);
    for (const r of ["/drinks/detoxes", "/drinks/caffeinated"]) assert.ok(routes.includes(r), `"tea" still suggests ${r}: ${routes}`);
    assert.deepEqual(await exactRoutes("tea"), [], `"tea" marked an exact route`);
    assert.deepEqual(await exactRoutes("Tea"), []);
  });

  test("E2 a query one route owns is exact on that route alone", async () => {
    assert.deepEqual(await exactRoutes("Smoothies"), ["/drinks/smoothies"]);
    assert.deepEqual(await exactRoutes("coffee"), ["/drinks/caffeinated"], "a hub's own keyword nobody else claims");
    assert.deepEqual(await exactRoutes("Detox Teas"), ["/drinks/detoxes/tea"]);
    assert.deepEqual(await exactRoutes("Caffeinated Tea"), ["/drinks/caffeinated/tea"]);
  });

  test("E4 a renamed detox drink is suggested under its display name, by either name, on its stored slug's route", async () => {
    const { DETOX_RENAMED_STORED_NAMES, detoxDisplayName } = await import("../../shared/detox-display-names");
    const { getCanonicalDrinkBySlug, getStoredCanonicalDrinkBySlug } = await import("../services/canonical-drinks-index");
    assert.equal(DETOX_RENAMED_STORED_NAMES.length, 20);
    for (const stored of DETOX_RENAMED_STORED_NAMES) {
      const shown = detoxDisplayName(stored);
      const slug = stored.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      // The lookup every collection, trending, challenge and what's-new answer goes through.
      assert.equal(getCanonicalDrinkBySlug(slug)?.name, shown, `${slug} is read as "${shown}"`);
      assert.equal(getCanonicalDrinkBySlug(slug)?.slug, slug);
      assert.equal(getStoredCanonicalDrinkBySlug(slug)?.name, stored, `${slug} is still stored as "${stored}"`);
      for (const q of [stored, shown, shown.toUpperCase()]) {
        const res = await call("GET", `/api/search/autocomplete?q=${encodeURIComponent(q)}`);
        assert.equal(res.status, 200, res.text);
        const exact = (res.json.drinks as Array<{ name: string; route: string; matchKind: string }>).filter((d) => d.matchKind === "recipe-exact");
        assert.deepEqual(exact.map((d) => [d.name, d.route]), [[shown, `/drinks/recipe/${slug}`]], `"${q}"`);
        // `query` echoes what the member typed, which may be the stored name; no suggestion may carry it.
        assert.ok(!JSON.stringify(res.json.drinks).includes(stored), `"${q}" suggests the stored name "${stored}"`);
      }
    }
    // Pass-through: an unrenamed detox juice and a drink from another page keep their names.
    assert.equal(getCanonicalDrinkBySlug("sunset-serenity-juice")?.name, "Sunset Serenity Juice");
    const sunset = await call("GET", `/api/search/autocomplete?q=${encodeURIComponent("Sunset Serenity Juice")}`);
    assert.ok(sunset.json.drinks.some((d: any) => d.matchKind === "recipe-exact" && d.name === "Sunset Serenity Juice"));
  });

  test("E3 a prefix or partial match is never exact", async () => {
    assert.ok((await drinksFor("smoo")).length > 0, "a prefix still gets suggestions");
    assert.deepEqual(await exactRoutes("smoo"), []);
    assert.deepEqual(await exactRoutes("affein"), []);
  });
}
