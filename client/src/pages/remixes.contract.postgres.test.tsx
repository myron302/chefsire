/**
 * The Remixes page renders what GET /api/remixes actually answers.
 *
 * Until 2026-12-25 it could not. The route answers `{ remixes: [{ remix, originalRecipe, user }], count, limit, offset }`, while
 * RemixesPage.tsx read the body as a flat array of `{ name, parentRecipeName, parentRecipeId, remixType, ... }`. The object has no
 * `.length`, so the page showed neither a card nor its empty state, and the "Total Remixes" count was blank, whatever production held.
 * Its search box and type buttons sent `search` and `type`, which the route ignored, and "View Recipe" built `/recipes/<id>`, which no
 * page serves (the catch-all shows the unfiltered list; #1904 fixed the same link in the header).
 *
 * So, as cook-together-duets.contract does, this suite does not trust a hand-written fixture of the response. It calls the REAL router
 * over HTTP on the production-shaped database, seeds the react-query cache with exactly the bodies that came back, and renders the real
 * page with the server renderer.
 *
 * Real HTTP, the real router, real SQL (CS_TEST_PG_URL; skipped otherwise).
 */
import "../../../server/test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import React, { act } from "react";
import { renderToString } from "react-dom/server";
// @ts-expect-error -- jsdom ships no types and @types/jsdom is not a dependency; the .test.ts suites that use it are outside tsc.
import { JSDOM } from "jsdom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import express from "express";
import pg from "pg";
import { testAuthHeader } from "../../../server/test-support/auth-test-env";

(globalThis as any).React ??= React;
// A real DOM, for R5's clicks and typing; the server renderer above it ignores it.
const dom = new JSDOM(`<div id="root"></div>`, { url: "http://localhost/remixes" });
for (const key of ["window", "document", "navigator", "location", "HTMLElement", "HTMLInputElement", "Node", "Event", "MouseEvent", "getComputedStyle"]) {
  Object.defineProperty(globalThis, key, { value: key === "window" ? dom.window : (dom.window as any)[key], configurable: true, writable: true });
}
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
// Loaded after the DOM exists: react-dom decides at load whether the `input` event is supported, and without a document it is not,
// so typing in the search box would never reach onChange.
const { createRoot } = await import("react-dom/client");

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("remixes page contract (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../../../server/test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "remix_contract");
  const local = new pg.Pool({ ...scratch.config, max: 4 });
  local.on("error", () => undefined);

  process.env.DATABASE_URL ||= "postgres://u:p@remix-contract.invalid/none";
  const { pool } = await import("../../../server/db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));

  const { makeInsert } = await import("../../../server/test-support/fixture-insert");
  const insert = makeInsert(local);
  const { default: remixesRouter } = await import("../../../server/routes/remixes");
  const app = express();
  app.use(express.json());
  app.use("/api/remixes", remixesRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));

  const { UserContext } = await import("@/contexts/UserContext");
  const { default: RemixesPage, remixListPath } = await import("./RemixesPage");

  const tag = randomUUID().slice(0, 8);
  const ids = { viewer: `remix-viewer-${tag}`, remixer: `remix-maker-${tag}`, other: `remix-other-${tag}` };
  test.before(async () => {
    await insert("users", { id: ids.viewer, username: ids.viewer, email: `${ids.viewer}@test.invalid`, display_name: "Viewer Display" });
    await insert("users", { id: ids.remixer, username: ids.remixer, email: `${ids.remixer}@test.invalid`, display_name: "Remixer Display" });
    await insert("users", { id: ids.other, username: ids.other, email: `${ids.other}@test.invalid`, display_name: "Other Display" });
    const recipe = async (title: string) => (await insert("recipes", { title, ingredients: JSON.stringify(["x"]), instructions: JSON.stringify(["y"]) })).id as string;
    const soup = await recipe("Grandma Tomato Soup");
    const pie = await recipe("Classic Apple Pie");
    await insert("recipe_remixes", { original_recipe_id: soup, remixed_recipe_id: await recipe("Smoky Vegan Tomato Soup"), user_id: ids.remixer,
      remix_type: "dietary_conversion", changes: JSON.stringify({ notes: "Swapped the cream for cashews." }), likes_count: 7, saves_count: 3 });
    await insert("recipe_remixes", { original_recipe_id: pie, remixed_recipe_id: await recipe("Cardamom Pear Pie"), user_id: ids.other,
      remix_type: "ingredient_swap", changes: JSON.stringify({}), likes_count: 2, saves_count: 0 });
    // Two the viewer may not see, both matching R6's searches: a remix its maker keeps private, and a remix of a private club's recipe
    // (recipe-visibility.ts), which the viewer is not in. They must never reach the list, by search or by type.
    await insert("recipe_remixes", { original_recipe_id: soup, remixed_recipe_id: await recipe("Hidden Private Tomato Soup"), user_id: ids.remixer,
      remix_type: "ingredient_swap", is_public: false });
    const club = await insert("clubs", { creator_id: ids.other, name: `Remix club ${tag}`, is_public: false });
    await insert("club_memberships", { club_id: club.id, user_id: ids.other, role: "owner" });
    const clubRecipe = (await insert("recipes", { title: "Secret Club Grandma Stew", ingredients: JSON.stringify(["x"]), instructions: JSON.stringify(["y"]), origin_club_id: club.id })).id;
    await insert("recipe_remixes", { original_recipe_id: clubRecipe, remixed_recipe_id: await recipe("Remix Of The Secret Stew"), user_id: ids.other,
      remix_type: "ingredient_swap" });
    // And the other side: a public recipe remixed INTO a private club's recipe.
    const clubRemix = (await insert("recipes", { title: "Secret Club Pear Remix", ingredients: JSON.stringify(["x"]), instructions: JSON.stringify(["y"]), origin_club_id: club.id })).id;
    await insert("recipe_remixes", { original_recipe_id: pie, remixed_recipe_id: clubRemix, user_id: ids.other, remix_type: "ingredient_swap" });
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  async function get(path: string) {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { headers: testAuthHeader(ids.viewer) });
    assert.equal(res.status, 200, `${path} answered ${res.status}`);
    return res.json();
  }

  /** The page's query key for a filter and search, and the request the page itself builds for them. */
  const page = (filter: string, search: string) => ({ key: ["/api/remixes", filter, search], path: remixListPath(filter, search) });

  /** The page opens on All with an empty box, so its first query is this key; a narrowed answer is seeded under it to render it. */
  const opening = page("all", "").key;

  function render(seed: [unknown[], unknown][]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    for (const [key, data] of seed) client.setQueryData(key, data);
    return renderToString(
      React.createElement(QueryClientProvider, { client },
        React.createElement(UserContext.Provider, { value: { user: { id: ids.viewer }, loading: false, sessionStatus: "ready" } as any },
          React.createElement(RemixesPage))),
    ).replace(/<!-- -->/g, "");
  }

  test("R1 the page shows each remix the route answers: its name, what it remixes, its kind, its notes, its maker and its counts", async () => {
    const { key, path } = page("all", "");
    const body = await get(path);
    assert.equal(body.remixes.length, 2, "the route must list both fixtures, or this proves nothing");
    const html = render([[key, body]]);
    for (const expected of [
      "Smoky Vegan Tomato Soup", "Grandma Tomato Soup", "Dietary Conversion", "Swapped the cream for cashews.", "Remixer Display", `@${ids.remixer}`, "7 Likes", "3 Saves",
      "Cardamom Pear Pie", "Classic Apple Pie", "Ingredient Swap", "Other Display",
    ]) assert.ok(html.includes(expected), `the rendered page does not show ${JSON.stringify(expected)}`);
    assert.doesNotMatch(html, /No Remixes Found/);
    assert.match(html, /<div class="text-3xl font-bold">2<\/div>/, "the header counts the remixes shown");
  });

  test("R2 a remix's link opens a search for that remix, among ChefSire's recipes; never the dead /recipes/<id>", async () => {
    const { key, path } = page("all", "");
    const html = render([[key, await get(path)]]);
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
    assert.ok(hrefs.includes("/recipes?q=Smoky+Vegan+Tomato+Soup&source=chefsire"), `no link to the remix: ${hrefs.join(", ")}`);
    assert.ok(hrefs.includes("/recipes?q=Cardamom+Pear+Pie&source=chefsire"), `no link to the second remix: ${hrefs.join(", ")}`);
    assert.deepEqual(hrefs.filter((h) => /^\/recipes\/[^?]/.test(h)), [], "a link of the dead /recipes/<id> shape");
  });

  test("R3 the type buttons and the search box narrow what the route answers, and the page shows only that", async () => {
    const byType = page("ingredient_swap", "");
    const typed = await get(byType.path);
    assert.deepEqual(typed.remixes.map((r: any) => r.remixedRecipe.title), ["Cardamom Pear Pie"]);
    const typedHtml = render([[opening, typed]]);
    assert.ok(typedHtml.includes("Cardamom Pear Pie"));
    assert.ok(!typedHtml.includes("Smoky Vegan Tomato Soup"), "a dietary conversion shown under Swaps");

    // The remix's own name, and the name of what it remixes, both find it; case does not matter.
    for (const term of ["smoky", "GRANDMA"]) {
      const searched = await get(page("all", term).path);
      assert.deepEqual(searched.remixes.map((r: any) => r.remixedRecipe.title), ["Smoky Vegan Tomato Soup"], `search ${term}`);
    }
    // A LIKE wildcard is a literal character, not "anything".
    assert.deepEqual((await get(page("all", "%").path)).remixes, []);
    assert.deepEqual((await get(page("dietary_conversion", "pear").path)).remixes, [], "type and search together");
    // An unknown type is not a filter that silently matches everything.
    const unknown = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/remixes?type=nonsense`, { headers: testAuthHeader(ids.viewer) });
    assert.equal(unknown.status, 400);
  });

  test("R5 in a browser, the Swaps button and the search box send the narrowed request and the cards follow it; Like moves the count", async () => {
    const port = (server.address() as AddressInfo).port;
    const sent: string[] = [];
    const realFetch = globalThis.fetch;
    // The page's relative requests go to the real router, as the signed-in viewer.
    globalThis.fetch = ((input: any, init: any = {}) => {
      const path = String(input);
      sent.push(`${init.method ?? "GET"} ${path}`);
      return realFetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { ...(init.headers ?? {}), ...testAuthHeader(ids.viewer) } });
    }) as typeof fetch;
    const root = createRoot(document.getElementById("root")!);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const settle = async (until: () => boolean, what: string) => {
      for (let i = 0; i < 100 && !until(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
      assert.ok(until(), `${what}; the page shows: ${document.body.textContent?.slice(0, 400)}`);
    };
    const text = () => document.body.textContent ?? "";
    const type = async (value: string) => {
      const box = document.querySelector<HTMLInputElement>('input[aria-label="Search remixes"]')!;
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
      await act(async () => { setter.call(box, value); box.dispatchEvent(new dom.window.Event("input", { bubbles: true })); });
    };
    const button = (label: RegExp) => [...document.querySelectorAll("button")].find((b) => label.test(b.textContent ?? ""))!;
    try {
      await act(async () => root.render(
        React.createElement(QueryClientProvider, { client },
          React.createElement(UserContext.Provider, { value: { user: { id: ids.viewer }, loading: false, sessionStatus: "ready" } as any },
            React.createElement(RemixesPage)))));
      await settle(() => text().includes("Smoky Vegan Tomato Soup") && text().includes("Cardamom Pear Pie"), "both remixes on opening");

      await act(async () => button(/^\s*Swaps\s*$/).click());
      await settle(() => !text().includes("Smoky Vegan Tomato Soup") && text().includes("Cardamom Pear Pie"), "Swaps shows the ingredient swap and hides the dietary conversion");
      assert.ok(sent.includes("GET /api/remixes?type=ingredient_swap"), `sent: ${sent.join(", ")}`);

      await act(async () => button(/^\s*All\s*$/).click());
      await type("grandma");
      await settle(() => !text().includes("Cardamom Pear Pie") && text().includes("Smoky Vegan Tomato Soup"), "a search for what it remixes finds it");
      assert.ok(sent.includes("GET /api/remixes?search=grandma"), `sent: ${sent.join(", ")}`);

      // The box stops at the route's limit, so a long paste is still a search the route answers, never a 400 shown as "no match".
      await type("x".repeat(150));
      const box = document.querySelector<HTMLInputElement>('input[aria-label="Search remixes"]')!;
      assert.equal(box.maxLength, 100);
      await settle(() => text().includes("No remix matches that search."), "a 100-character search answers, and matches nothing");
      assert.ok(sent.includes(`GET /api/remixes?search=${"x".repeat(100)}`), "the request carries the first 100 characters");
      const long = await realFetch(`http://127.0.0.1:${port}/api/remixes?search=${"x".repeat(100)}`, { headers: testAuthHeader(ids.viewer) });
      assert.equal(long.status, 200, "the route accepts what the box allows");

      // Like re-reads the list, so the count the member sees moves.
      await type("smoky");
      await settle(() => text().includes("7 Likes"), "the soup's count before the like");
      await act(async () => button(/7 Likes/).click());
      await settle(() => text().includes("8 Likes"), "the count after the like");
      assert.ok(sent.some((r) => /^POST \/api\/remixes\/[^/]+\/like$/.test(r)), `sent: ${sent.join(", ")}`);

      // A request that fails is said to have failed, not shown as an empty search.
      globalThis.fetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;
      await type("anything");
      await settle(() => text().includes("Couldn't load remixes"), "a failed request says so");
      assert.ok(!text().includes("No remix matches that search."));
    } finally {
      await act(async () => root.unmount());
      globalThis.fetch = realFetch;
    }
  });

  test("R6 a remix the viewer may not see is never listed: not by default, not by type, not by searching for it or what it remixes", async () => {
    const titles = async (path: string) => (await get(path)).remixes.map((r: any) => r.remixedRecipe.title).sort();
    assert.deepEqual(await titles(remixListPath("all", "")), ["Cardamom Pear Pie", "Smoky Vegan Tomato Soup"]);
    assert.deepEqual(await titles(remixListPath("ingredient_swap", "")), ["Cardamom Pear Pie"]);
    for (const term of ["hidden", "secret", "tomato"]) {
      assert.deepEqual((await titles(remixListPath("all", term))).filter((t: string) => /Hidden|Secret/.test(t)), [], `search ${term}`);
    }
    assert.deepEqual(await titles(remixListPath("all", "grandma")), ["Smoky Vegan Tomato Soup"], "the private club's Grandma Stew is not searchable");
    // Not vacuous: the club's own member does see its remix.
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${remixListPath("all", "secret")}`, { headers: testAuthHeader(ids.other) });
    assert.deepEqual((await res.json()).remixes.map((r: any) => r.remixedRecipe.title).sort(), ["Remix Of The Secret Stew", "Secret Club Pear Remix"]);
  });

  test("R4 with nothing to show, the page says so, and does not point to a Remix button the app does not have", async () => {
    const body = await get(page("all", "no such remix anywhere").path);
    assert.deepEqual(body.remixes, []);
    const html = render([[opening, body]]);
    assert.match(html, /No Remixes Found/);
    assert.doesNotMatch(html, /click the &quot;Remix&quot; button|click the "Remix" button/);
  });
}
