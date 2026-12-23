import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

const fixture = `<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1">
</head><body><main id="fixture"></main><script type="module" src="/src/pages/substitutions/SubstitutionsPage.browser.fixture.tsx"></script></body></html>`;

test("cook search component at a 390 CSS pixel phone viewport", { timeout: 60_000 }, async (t) => {
  const preview = await createServer({
    server: { host: "127.0.0.1", port: 4513, strictPort: true },
    plugins: [{
      name: "chef-cook-browser-fixture",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (req.url !== "/_cook-search-test") return next();
          try {
            const html = await server.transformIndexHtml(req.url, fixture);
            res.setHeader("Content-Type", "text/html");
            res.end(html);
          } catch (err) {
            next(err);
          }
        });
      },
    }],
  });
  t.after(() => preview.close());
  await preview.listen();
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  const page = await context.newPage();
  const requests: URL[] = [];
  const base = { id: "m1", ingredient: "Miso", text: "Soy sauce", ratio: "1 tsp for 1 tbsp", context: "Soup", components: [{ item: "soy sauce", amount: 1, unit: "tsp" }], method: {}, dietTags: [], allergenFlags: ["soy"], provenance: [{ source: "reviewed-pilot" }] };
  let nextOutcome: "ok" | "error" | "changed" | "hold" = "error";
  const firstDirect = Array.from({ length: 24 }, (_, idx) => ({
    ...base, id: `chili-${idx + 1}`, ingredient: "Chili powder", text: `Direct swap ${idx + 1}`,
  }));
  let release: () => void = () => {};
  let relatedOutcome: "ok" | "error" | "changed" | "hold" = "error";
  let releaseRelated: () => void = () => {};
  const initialRelated = Array.from({ length: 24 }, (_, idx) => ({
    ...base, id: `related-${idx + 1}`, ingredient: "A different ingredient", text: `Related swap ${idx + 1}`,
  }));
  await page.route("**/api/substitutions?*", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const q = url.searchParams.get("q");
    if (q === "Related test") {
      assert.equal(url.searchParams.get("relatedPages"), "1");
      if (!url.searchParams.has("relatedCursor")) {
        const filtered = url.searchParams.has("diet");
        return route.fulfill({ json: {
          ingredient: q, direct: filtered ? [] : [{ ...base, ingredient: q, text: "One direct swap" }],
          related: filtered ? [] : initialRelated, supportedDietTags: ["dairy-free"], suggestion: null,
          directPage: { nextCursor: null, limited: false },
          relatedPage: { nextCursor: filtered ? null : "related-cursor-one", limited: false },
        } });
      }
      assert.equal(url.searchParams.get("relatedCursor"), "related-cursor-one");
      assert.equal(url.searchParams.has("directCursor"), false);
      if (relatedOutcome === "error") return route.fulfill({ status: 503 });
      if (relatedOutcome === "changed") return route.fulfill({ status: 409 });
      if (relatedOutcome === "hold") await new Promise<void>((resolve) => { releaseRelated = resolve; });
      return route.fulfill({ json: {
        related: [{ ...initialRelated[0], id: "related-25", text: "Recovered related match" }],
        relatedPage: { nextCursor: null, limited: true },
      } }).catch(() => {/* A search or filter change can abort a held response. */});
    }
    if (q === "Scan limit") return route.fulfill({ json: {
      ingredient: q, direct: [{ ...base, ingredient: q }], related: [],
      supportedDietTags: ["dairy-free"], suggestion: null,
      directPage: { nextCursor: null, limited: true },
    } });
    if (q === "Chili powder") {
      if (!url.searchParams.has("directCursor")) {
        const filtered = url.searchParams.has("diet");
        return route.fulfill({ json: {
          ingredient: q, direct: filtered ? [] : firstDirect,
          related: filtered ? [] : [{ ...base, text: q, ingredient: "Cumin" }],
          suggestion: null, supportedDietTags: ["dairy-free"],
          directPage: { nextCursor: filtered ? null : "cursor-one", limited: false },
        } });
      }
      assert.equal(url.searchParams.get("directCursor"), "cursor-one");
      if (nextOutcome === "error") return route.fulfill({ status: 503 });
      if (nextOutcome === "changed") return route.fulfill({ status: 409 });
      if (nextOutcome === "hold") await new Promise<void>((resolve) => { release = resolve; });
      return route.fulfill({ json: {
        direct: [{ ...firstDirect[0], id: "chili-25", text: "Previously displaced swap" }],
        directPage: { nextCursor: null, limited: false },
      } }).catch(() => {/* Navigation deliberately can abort the held response. */});
    }
    const preservationLookup = q === "pickling salt" || q === "canning salt";
    const response = preservationLookup
      ? { ingredient: q, direct: [{ ...base, id: "preserving-control", ingredient: q, text: "Table salt", ratio: "", context: "", components: [], allergenFlags: [] }], related: [], suggestion: null }
      : q === "butermilk"
      ? { ingredient: null, direct: [], related: [], suggestion: "buttermilk" }
      : url.searchParams.has("diet")
        ? { ingredient: "Miso", direct: [], related: [], suggestion: null }
        : { ingredient: "Miso", direct: [base, { ...base, id: "m2", text: "Umeboshi purée (general)", ratio: "", method: {}, components: [{ item: "Umeboshi purée" }], provenance: [{ source: "substitution_pairs.json" }] }], related: [{ ...base, id: "r1", ingredient: "Soy sauce", text: "Miso" }], suggestion: null };
    await route.fulfill({ json: { ...response, supportedDietTags: ["dairy-free"] } });
  });
  await page.goto("http://127.0.0.1:4513/_cook-search-test");
  const input = page.getByLabel("Ingredient to replace", { exact: true });
  await page.getByRole("button", { name: "Miso", exact: true }).click();
  await page.getByRole("heading", { name: "Swaps for Miso", exact: true }).waitFor();
  assert.equal(await input.inputValue(), "Miso");
  assert.equal(requests.at(-1)?.searchParams.get("view"), "cook");
  const direct = page.getByRole("region", { name: "Swaps for Miso", exact: true });
  assert.ok(await direct.getByText("Ratio: 1 tsp for 1 tbsp", { exact: true }).isVisible());
  assert.ok(await direct.getByText("Ratio not available", { exact: true }).isVisible());
  const soyCard = direct.getByRole("article").filter({ has: page.getByRole("heading", { name: "Soy sauce", exact: true }) });
  assert.equal(await soyCard.count(), 1);
  assert.ok(await soyCard.getByText("Listed allergen warnings: soy", { exact: false }).isVisible());
  const measured = await page.evaluate(() => ({ width: window.innerWidth, documentWidth: document.documentElement.scrollWidth, touch: navigator.maxTouchPoints }));
  assert.equal(measured.width, 390);
  assert.ok(measured.touch > 0);
  assert.ok(measured.documentWidth <= 392, `unexpected horizontal overflow: ${measured.documentWidth}`);
  assert.equal(await page.getByText("Best for", { exact: false }).count(), 0);
  assert.equal(await page.getByText("Replacing Soy sauce", { exact: true }).isVisible(), false);
  await page.getByText("Related and reverse matches (1)", { exact: true }).click();
  assert.ok(await page.getByText("Replacing Soy sauce", { exact: true }).isVisible());
  await page.getByRole("checkbox", { name: "Dairy-free" }).check();
  await page.getByText("No results carry all the selected tags.", { exact: false }).waitFor();
  assert.equal(requests.at(-1)?.searchParams.get("diet"), "dairy-free");
  await page.getByRole("button", { name: "Clear dietary filters" }).click();
  await input.fill("butermilk");
  await page.getByText("Did you mean", { exact: false }).waitFor();
  await page.getByRole("button", { name: "buttermilk", exact: true }).last().click();
  assert.equal(await input.inputValue(), "buttermilk");

  await input.fill("Chili powder");
  const chili = page.getByRole("region", { name: "Swaps for Chili powder", exact: true });
  const expand = chili.getByText("Show 19 more direct swaps", { exact: true });
  const more = chili.getByRole("button", { name: "Load more direct swaps", exact: true });
  const old = chili.getByRole("heading", { name: "Direct swap 24", exact: true });
  const added = chili.getByRole("heading", { name: "Previously displaced swap", exact: true });
  const related = page.getByText("Related and reverse matches (1)", { exact: true });
  await expand.tap();
  assert.equal(requests.at(-1)?.searchParams.get("directPages"), "1");
  assert.equal(requests.at(-1)?.searchParams.has("directCursor"), false, "expanding loaded cards does not fetch");
  assert.ok(await old.isVisible());
  await more.tap();
  await chili.getByRole("alert").getByText("Couldn’t load more swaps.", { exact: false }).waitFor();
  assert.ok(await old.isVisible());

  nextOutcome = "changed";
  await chili.getByRole("button", { name: "Try loading more again", exact: true }).tap();
  await chili.getByRole("button", { name: "Refresh swaps", exact: true }).tap();
  await expand.tap();
  nextOutcome = "ok";
  await more.tap();
  await added.waitFor();
  assert.ok(await old.isVisible());
  assert.equal(await more.count(), 0);
  assert.equal(await chili.getByRole("article").count(), 25);
  assert.equal(await chili.getByRole("article").last().evaluate((el) => el === document.activeElement), true);
  assert.ok(await related.isVisible());
  const afterExpansion = await page.evaluate(() => ({ width: window.innerWidth, documentWidth: document.documentElement.scrollWidth }));
  assert.equal(afterExpansion.documentWidth, afterExpansion.width);

  await input.fill("Miso");
  await direct.waitFor();
  await input.fill("Chili powder");
  await expand.tap();
  nextOutcome = "hold";
  const incoming = page.waitForRequest((req) => new URL(req.url()).searchParams.has("directCursor"));
  await more.tap();
  await incoming;
  await page.getByRole("checkbox", { name: "Dairy-free" }).check();
  await page.getByText("No results carry all the selected tags.", { exact: false }).waitFor();
  release();
  assert.equal(await added.count(), 0);
  assert.equal(await more.count(), 0);
  await page.getByRole("button", { name: "Clear dietary filters" }).tap();
  await input.fill("Scan limit");
  const capped = page.getByRole("region", { name: "Swaps for Scan limit", exact: true });
  await capped.waitFor();
  assert.equal(await capped.getByRole("article").count(), 1);
  await page.getByText("There are more catalog entries than this search can show.", { exact: false }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Load more direct swaps", exact: true }).count(), 0);

  const preserving = page.getByRole("note", { name: "Preserving food?" });
  assert.equal(await preserving.count(), 0);
  for (const query of ["pickling salt", "canning salt"]) {
    await input.fill(query);
    await preserving.getByText(/use the type and amount of salt in a tested recipe/i).waitFor();
    await page.getByRole("heading", { name: "Swaps for " + query, exact: true }).waitFor();
    await page.getByRole("heading", { name: "Table salt", exact: true }).waitFor();
    assert.equal(await preserving.count(), 1);
    const width = await page.evaluate(() => [window.innerWidth, document.documentElement.scrollWidth]);
    assert.deepEqual(width, [390, 390]);
  }
  await input.fill("kosher salt");
  await preserving.waitFor({ state: "hidden" });

  await input.fill("Related test");
  const relatedSummary = page.getByText("Related and reverse matches (24)", { exact: true });
  const relatedDirect = page.getByRole("region", { name: "Swaps for Related test", exact: true });
  const moreRelated = page.getByRole("button", { name: "Load more related matches", exact: true });
  const firstRelated = page.getByRole("heading", { name: "Related swap 1", exact: true });
  const recoveredRelated = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: "Recovered related match", exact: true }),
  });
  await relatedSummary.waitFor();
  assert.equal(await firstRelated.isVisible(), false);
  await relatedSummary.tap();
  assert.equal(requests.at(-1)?.searchParams.has("relatedCursor"), false, "opening related list does not fetch");
  await page.getByText("These replace a different ingredient.", { exact: false }).waitFor();
  const relatedButton = await moreRelated.boundingBox();
  assert.ok(relatedButton && relatedButton.height >= 44 && relatedButton.x >= 0 && relatedButton.x + relatedButton.width <= 390);
  await moreRelated.tap();
  await page.getByRole("alert").getByText("Couldn’t load more related matches.", { exact: false }).waitFor();
  assert.ok(await firstRelated.isVisible());
  relatedOutcome = "changed";
  await page.getByRole("button", { name: "Try loading related matches again", exact: true }).tap();
  await page.getByRole("button", { name: "Refresh related matches", exact: true }).tap();
  await relatedSummary.tap();
  relatedOutcome = "ok";
  await moreRelated.tap();
  await recoveredRelated.waitFor();
  assert.ok(await firstRelated.isVisible());
  assert.equal(await relatedDirect.getByRole("article").count(), 1);
  assert.equal(await relatedDirect.getByText("Recovered related match", { exact: true }).count(), 0);
  assert.equal(await recoveredRelated.evaluate((el) => el === document.activeElement), true);
  await page.getByText("More related matches exist.", { exact: false }).waitFor();
  assert.equal(await moreRelated.count(), 0);
  assert.deepEqual(await page.evaluate(() => [window.innerWidth, document.documentElement.scrollWidth]), [390, 390]);

  await input.fill("Miso");
  await direct.waitFor();
  await input.fill("Related test");
  await relatedSummary.tap();
  relatedOutcome = "hold";
  const relatedIncoming = page.waitForRequest((req) => new URL(req.url()).searchParams.has("relatedCursor"));
  await moreRelated.tap();
  await relatedIncoming;
  await page.getByRole("checkbox", { name: "Dairy-free" }).check();
  await page.getByText("No results carry all the selected tags.", { exact: false }).waitFor();
  releaseRelated();
  assert.equal(await recoveredRelated.count(), 0);
  assert.equal(await moreRelated.count(), 0);
});

test("a recipe opens Cook lookup without losing the original recipe or passing ingredient text", { timeout: 60_000 }, async (t) => {
  const preview = await createServer({
    server: { host: "127.0.0.1", port: 4514, strictPort: true },
    plugins: [{
      name: "chef-recipe-to-cook-fixture",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          const pathname = req.url?.split("?")[0];
          if (pathname !== "/_cook-search-test" && pathname !== "/substitutions") return next();
          try {
            const html = await server.transformIndexHtml(req.url!, fixture);
            res.setHeader("Content-Type", "text/html");
            res.end(html);
          } catch (err) {
            next(err);
          }
        });
      },
    }],
  });
  t.after(() => preview.close());
  await preview.listen();
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const origin = "http://127.0.0.1:4514";
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390 });
    try {
      const requests: string[] = [];
      await context.route("**/api/substitutions?*", (route) => {
        const request = route.request();
        assert.equal(request.method(), "GET");
        requests.push(new URL(request.url()).searchParams.get("q") ?? "");
        return route.fulfill({ json: { ingredient: "Buttermilk", direct: [], related: [], suggestion: null, supportedDietTags: [] } });
      });
      const page = await context.newPage();
      await page.goto(origin + "/_cook-search-test?recipe-fixture=first-party");
      const section = page.getByRole("region", { name: "Ingredients" });
      const lookup = section.getByRole("link", { name: "Find ingredient substitutions (opens in a new tab)" });
      await lookup.waitFor();
      assert.deepEqual(await section.getByRole("listitem").allTextContents(), [
        "1½ cups buttermilk, cold", "2 eggs, separated", "¼ cup flour & <not markup>",
      ]);
      assert.equal(await section.locator("not").count(), 0);
      const [cook] = await Promise.all([context.waitForEvent("page"), width === 390 ? lookup.tap() : lookup.click()]);
      const search = cook.getByLabel("Ingredient to replace", { exact: true });
      await search.waitFor();
      assert.equal(cook.url(), origin + "/substitutions");
      assert.equal(await cook.evaluate(() => window.opener), null);
      assert.equal(await search.inputValue(), "");
      assert.deepEqual(requests, []);
      await Promise.all([
        cook.waitForResponse((response) => response.url().includes("/api/substitutions?")),
        search.fill("Buttermilk"),
      ]);
      assert.deepEqual(requests, ["Buttermilk"]);
      assert.equal(await page.getByText("Stir and bake.").isVisible(), true);
      for (const mode of ["external", "malformed"]) {
        await page.goto(origin + "/_cook-search-test?recipe-fixture=" + mode);
        await page.getByText("Stir and bake.").waitFor();
        assert.equal(await page.getByRole("region", { name: "Ingredients" }).count(), 0);
      }
    } finally {
      await context.close();
    }
  }
});
