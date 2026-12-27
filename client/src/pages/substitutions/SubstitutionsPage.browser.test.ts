import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

const fixture = `<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1">
</head><body><main id="fixture"></main><script type="module" src="/src/pages/substitutions/SubstitutionsPage.browser.fixture.tsx"></script></body></html>`;

test("Cook opens valid ingredient deep links without changing ordinary or malformed searches", { timeout: 60_000 }, async (t) => {
  const preview = await createServer({
    server: { host: "127.0.0.1", port: 4515, strictPort: true },
    plugins: [{
      name: "chef-cook-deep-link-fixture",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (req.url?.split("?")[0] !== "/substitutions") return next();
          try {
            // The fixture must render even when the address-bar query has invalid UTF-8.
            const html = await server.transformIndexHtml("/substitutions", fixture);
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
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    try {
      const requested: string[] = [];
      await page.route("**/api/substitutions?*", (route) => {
        const request = route.request();
        assert.equal(request.method(), "GET");
        const q = new URL(request.url()).searchParams.get("q")!;
        requested.push(q);
        return route.fulfill({ json: { ingredient: q, direct: [
          { id: q, ingredient: q, text: "Fixture swap", components: [], method: null, ratio: null, context: null,
            dietTags: [], allergenFlags: [], provenance: [] },
        ], related: [], suggestion: null, supportedDietTags: ["vegan"] } });
      });
      const link = "http://127.0.0.1:4515/substitutions";
      const input = page.getByLabel("Ingredient to replace", { exact: true });
      for (const [suffix, term] of [["?q=Buttermilk", "Buttermilk"], ["?q=Cr%C3%A8me%20fra%C3%AEche", "Crème fraîche"], ["?q=50%25+cocoa&other=%ZZ", "50% cocoa"]]) {
        const before = requested.length;
        await page.goto(link + suffix);
        await page.getByRole("heading", { name: "Swaps for " + term }).waitFor();
        assert.equal(await input.inputValue(), term);
        assert.deepEqual(requested.slice(before), [term]);
        assert.equal(await page.getByRole("checkbox", { name: "Vegan" }).isChecked(), false);
      }
      for (const suffix of ["", "?q=%20", "?q=A", "?q=Egg&q=Milk", "?q=" + "a".repeat(81), "?q=Egg%00", "?q=%E0%A4", "?q=%ZZ", "?q=Egg%2", "?q=Egg%09", "?q=%09Egg", "?q=Egg&%71=Milk", "?diet=vegan"]) {
        const before = requested.length;
        await page.goto(link + suffix);
        assert.equal(await input.inputValue(), "");
        // Test the absence of a scheduled API call beyond the search debounce.
        await page.waitForTimeout(350);
        assert.equal(requested.length, before);
      }
      await page.goto(link + "?q=Egg%20%26%20milk");
      await page.getByRole("heading", { name: "Swaps for Egg & milk" }).waitFor();
      await input.fill("Miso");
      await page.getByRole("heading", { name: "Swaps for Miso" }).waitFor();
      assert.equal(await input.inputValue(), "Miso");
      assert.equal(new URL(page.url()).searchParams.get("q"), "Egg & milk");
      await page.evaluate(() => {
        const copies: string[] = [];
        document.documentElement.dataset.copies = JSON.stringify(copies);
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: async (value: string) => {
            if (document.documentElement.dataset.denyCopy === "true") throw new Error("Clipboard blocked");
            copies.push(value);
            document.documentElement.dataset.copies = JSON.stringify(copies);
          } },
        });
      });
      await input.fill("Crème fraîche & milk");
      await page.getByRole("heading", { name: "Swaps for Crème fraîche & milk" }).waitFor();
      await page.getByRole("checkbox", { name: "Vegan" }).check();
      const copy = page.getByRole("button", { name: "Copy search link" });
      assert.equal(await page.locator("html").getAttribute("data-copies"), "[]");
      await copy.focus();
      await page.keyboard.press("Enter");
      await page.getByText("Search link copied. Dietary filters aren’t included.").waitFor();
      assert.equal(await copy.evaluate((el) => el === document.activeElement), true);
      const [copied] = JSON.parse((await page.locator("html").getAttribute("data-copies"))!);
      const url = new URL(copied);
      assert.equal(url.pathname, "/substitutions");
      assert.deepEqual([...url.searchParams], [["q", "Crème fraîche & milk"]]);
      assert.equal(new URL(page.url()).searchParams.get("q"), "Egg & milk");
      await input.fill("Buttermilk");
      await page.getByRole("heading", { name: "Swaps for Buttermilk" }).waitFor();
      assert.equal(await page.getByText("Search link copied.", { exact: false }).count(), 0);
      await page.evaluate(() => { document.documentElement.dataset.denyCopy = "true"; });
      await copy.click();
      await page.getByText("Couldn’t copy the search link.", { exact: false }).waitFor();
      assert.equal(await page.getByRole("link", { name: "Open ingredient link" }).getAttribute("href"), "/substitutions?q=Buttermilk");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.goto(copied);
      await page.getByRole("heading", { name: "Swaps for Crème fraîche & milk" }).waitFor();
      assert.equal(await page.getByRole("checkbox", { name: "Vegan" }).isChecked(), false);
    } finally {
      await page.close();
    }
  }
});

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
  const measuredWithoutRatio = {
    ...base, id: "m3", ingredient: "Fixture ingredient (1 piece)", text: "Measured preview swap", ratio: "",
    components: [{ item: "fixture powder", amount: 0.25, unit: "cup" }],
    allergenFlags: [],
  };
  const incompleteMeasure = {
    ...base, id: "m4", text: "Incomplete preview swap", ratio: "",
    components: [{ item: "fixture powder", amount: 2 }],
    allergenFlags: [],
  };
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
        : { ingredient: "Miso", direct: [base, { ...base, id: "m2", text: "Umeboshi purée (general)", ratio: "", method: {}, components: [{ item: "Umeboshi purée" }], provenance: [{ source: "substitution_pairs.json" }] }, measuredWithoutRatio, incompleteMeasure], related: [{ ...base, id: "r1", ingredient: "Soy sauce", text: "Miso" }], suggestion: null };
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
  const unmeasuredCard = direct.getByRole("article").filter({ has: page.getByRole("heading", { name: "Umeboshi purée", exact: true }) });
  assert.ok(await unmeasuredCard.getByText("Ratio not available", { exact: true }).isVisible());
  const measuredCard = direct.getByRole("article").filter({ has: page.getByRole("heading", { name: "Measured preview swap", exact: true }) });
  assert.ok(await measuredCard.getByText("Replacing Fixture ingredient (1 piece)", { exact: true }).isVisible());
  assert.ok(await measuredCard.getByText("0.25 cup fixture powder", { exact: true }).isVisible());
  assert.ok(await measuredCard.getByText("No separate ratio is listed. See the measured ingredients below.", { exact: true }).isVisible());
  assert.equal(await measuredCard.getByRole("button", { name: /copy ratio/i }).count(), 0);
  const incompleteCard = direct.getByRole("article").filter({ has: page.getByRole("heading", { name: "Incomplete preview swap", exact: true }) });
  assert.ok(await incompleteCard.getByText("Ratio not available", { exact: true }).isVisible());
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
  await page.getByRole("button", { name: "Clear dietary filters" }).press("Enter");
  const clearedFilter = page.getByRole("checkbox", { name: "Dairy-free" });
  assert.equal(await clearedFilter.evaluate((el) => el === document.activeElement), true);
  assert.equal(await clearedFilter.isChecked(), false);
  await direct.waitFor();
  assert.equal(requests.at(-1)?.searchParams.has("diet"), false);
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
  const directRetry = chili.getByRole("button", { name: "Try loading more again", exact: true });
  await directRetry.focus();
  await page.keyboard.press("Enter");
  const directRefresh = chili.getByRole("button", { name: "Refresh swaps", exact: true });
  await directRefresh.waitFor();
  assert.ok(await directRefresh.evaluate((el) => el === document.activeElement), "stale direct cursor moves keyboard focus to Refresh");
  await page.keyboard.press("Enter");
  assert.ok(await input.evaluate((el) => el === document.activeElement), "refresh returns keyboard focus to search");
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

  const clearJel = page.getByRole("note", { name: "Check the ClearJel type" });
  for (const query of ["ClearJel", "instant clear jel", "cook-type ClearJel", "clear jel for canning"]) {
    await input.fill(query);
    await clearJel.getByText(/not interchangeable/).waitFor();
    assert.deepEqual(await page.evaluate(() => [window.innerWidth, document.documentElement.scrollWidth]), [390, 390]);
  }
  for (const query of ["cornstarch", "clear jelly", "instant clearjel substitute"]) {
    await input.fill(query);
    await clearJel.waitFor({ state: "hidden" });
  }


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
  const relatedRetry = page.getByRole("button", { name: "Try loading related matches again", exact: true });
  await relatedRetry.focus();
  await page.keyboard.press("Enter");
  const relatedRefresh = page.getByRole("button", { name: "Refresh related matches", exact: true });
  await relatedRefresh.waitFor();
  assert.ok(await relatedRefresh.evaluate((el) => el === document.activeElement), "stale related cursor moves keyboard focus to Refresh");
  await page.keyboard.press("Enter");
  assert.ok(await input.evaluate((el) => el === document.activeElement), "refresh returns keyboard focus to search");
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

test("Cook shows exact Egg allergen notes without changing dietary matches", { timeout: 60_000 }, async (t) => {
  const preview = await createServer({
    server: { host: "127.0.0.1", port: 4516, strictPort: true },
    plugins: [{
      name: "chef-cook-egg-allergen-fixture",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (req.url !== "/_cook-search-test") return next();
          try {
            const html = await server.transformIndexHtml("/_cook-search-test", fixture);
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
  const seed = { ingredient: "Egg", context: "baking", method: null, ratio: null, allergenFlags: [], provenance: [] };
  const tofu = { ...seed, id: "224c6edb-70ae-4d17-8933-4ac9b682c2c0", text: "0.25 cup silken tofu, pureed (baking)",
    components: [{ item: "silken tofu, pureed", amount: 0.25, unit: "cup" }], dietTags: ["vegan"] };
  const almond = { ...seed, id: "7953b4cb-f40c-4144-b55d-b58b23d67584", text: "0.5 cup almond butter (baking)",
    components: [{ item: "almond butter", amount: 0.5, unit: "cup" }], dietTags: ["gluten-free"] };
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    try {
      await page.route("**/api/substitutions?*", (route) => {
        const params = new URL(route.request().url()).searchParams;
        const diet = params.get("diet");
        // Same IDs with changed data, plus a separate row with the same text, must not inherit a note.
        const direct = params.get("q") === "Changed fixture"
          ? [{ ...tofu, text: tofu.text + " (updated)" }, { ...almond, components: [{ item: "sunflower seed butter" }] },
            { ...tofu, id: "another-tofu" }]
          : diet === "vegan" ? [tofu] : diet === "gluten-free" ? [almond] : [tofu, almond];
        return route.fulfill({ json: { ingredient: "Egg", direct, related: [], suggestion: null, supportedDietTags: ["vegan", "gluten-free"] } });
      });
      await page.goto("http://127.0.0.1:4516/_cook-search-test");
      const input = page.getByLabel("Ingredient to replace", { exact: true });
      const soyNote = page.getByText("Silken tofu is usually soy-based.", { exact: false });
      const almondNote = page.getByText("Almond butter contains almonds", { exact: false });
      await input.fill("Egg");
      await soyNote.waitFor();
      await almondNote.waitFor();
      assert.equal(await page.getByText("They aren’t allergy screening.", { exact: false }).isVisible(), true);
      await page.getByRole("checkbox", { name: "Vegan", exact: true }).check();
      await page.getByText("1 direct swap, 0 related", { exact: true }).waitFor();
      assert.equal(await soyNote.count(), 1);
      assert.equal(await almondNote.count(), 0);
      await page.getByRole("button", { name: "Clear dietary filters" }).click();
      await almondNote.waitFor();
      await page.getByRole("checkbox", { name: "Gluten-free", exact: true }).check();
      await page.getByText("1 direct swap, 0 related", { exact: true }).waitFor();
      assert.equal(await almondNote.count(), 1);
      assert.equal(await soyNote.count(), 0);
      await page.getByRole("button", { name: "Clear dietary filters" }).click();
      await input.fill("Changed fixture");
      await page.getByText("3 direct swaps, 0 related", { exact: true }).waitFor();
      assert.equal(await almondNote.count() + await soyNote.count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    } finally {
      await page.close();
    }
  }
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

test("successful Cook pagination keeps focus when the reader moves away", { timeout: 60_000 }, async (t) => {
  const path = "/_cook-pagination-focus-test";
  const preview = await createServer({
    server: { host: "127.0.0.1", port: 4518, strictPort: true },
    plugins: [{
      name: "chef-cook-pagination-focus-fixture",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (req.url?.split("?")[0] !== path) return next();
          try {
            res.setHeader("Content-Type", "text/html");
            res.end(await server.transformIndexHtml(path, fixture));
          } catch (error) {
            next(error);
          }
        });
      },
    }],
  });
  t.after(() => preview.close());
  await preview.listen();
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  for (const lane of ["direct", "related"] as const) {
    for (const moveAway of [true, false]) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const row = (id: string) => ({
        id, ingredient: "miso", text: id, components: [], method: null, ratio: null,
        context: null, dietTags: [], allergenFlags: [], provenance: [],
      });
      let signalStarted!: () => void;
      let release!: () => void;
      const requested = new Promise<void>((resolve) => { signalStarted = resolve; });
      const responseGate = new Promise<void>((resolve) => { release = resolve; });
      try {
        await page.route("**/api/substitutions?*", async (route) => {
          const params = new URL(route.request().url()).searchParams;
          assert.equal(route.request().method(), "GET");
          if (params.get(lane + "Cursor")) {
            signalStarted();
            await responseGate;
            return route.fulfill({ json: {
              [lane]: [row(lane + "-added")],
              [lane + "Page"]: { nextCursor: null, limited: false },
            } });
          }
          return route.fulfill({ json: {
            ingredient: "miso",
            direct: Array.from({ length: 6 }, (_, n) => row("direct-" + n)),
            related: [row("related-0")], supportedDietTags: ["vegan"], suggestion: null,
            directPage: { nextCursor: "fixture-direct", limited: false },
            relatedPage: { nextCursor: "fixture-related", limited: false },
          } });
        });
        await page.goto("http://127.0.0.1:4518" + path + "?q=miso");
        await page.getByRole("heading", { name: "Swaps for miso" }).waitFor();
        await page.getByText(lane === "direct" ? "Show 1 more direct swaps" : "Related and reverse matches (1)", { exact: true }).click();
        const trigger = page.getByRole("button", { name: lane === "direct" ? "Load more direct swaps" : "Load more related matches", exact: true });
        await trigger.focus();
        await page.keyboard.press("Enter");
        await requested;
        const input = page.getByRole("searchbox", { name: "Ingredient to replace" });
        if (moveAway) await input.focus();
        release();
        const added = page.locator("article").filter({ has: page.getByRole("heading", { name: lane + "-added", exact: true }) });
        await added.waitFor();
        await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const expected = moveAway ? input : added;
        assert.equal(await expected.evaluate((node) => node === document.activeElement), true, lane + (moveAway ? " preserves deliberate search focus" : " moves retained focus to the new card"));
      } finally {
        release();
        await page.close();
      }
    }
  }
});

test("retrying the first Cook request restores keyboard focus without moving touch focus", { timeout: 60_000 }, async (t) => {
  const path = "/_cook-first-retry-test";
  const preview = await createServer({
    server: { host: "127.0.0.1", port: 4519, strictPort: true },
    plugins: [{
      name: "chef-cook-first-retry-fixture",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (req.url?.split("?")[0] !== path) return next();
          try {
            res.setHeader("Content-Type", "text/html");
            res.end(await server.transformIndexHtml(path, fixture));
          } catch (error) {
            next(error);
          }
        });
      },
    }],
  });
  t.after(() => preview.close());
  await preview.listen();
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  for (const width of [390, 1280]) {
    const actions = width === 390 ? ["Enter", "Space", "tap"] : ["Enter", "Space"];
    for (const action of actions) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390 });
      try {
        let calls = 0;
        await page.route("**/api/substitutions?*", (route) => {
          assert.equal(route.request().method(), "GET");
          assert.equal(new URL(route.request().url()).searchParams.get("q"), "Miso");
          if (++calls === 1) return route.fulfill({ status: 503 });
          return route.fulfill({ json: {
            ingredient: "Miso", related: [], suggestion: null, supportedDietTags: [],
            direct: [{
              id: "m1", ingredient: "Miso", text: "Fixture swap", ratio: "", context: "",
              components: [], method: {}, dietTags: [], allergenFlags: [], provenance: [],
            }],
          } });
        });
        await page.goto("http://127.0.0.1:4519" + path + "?q=Miso");
        const search = page.getByLabel("Ingredient to replace", { exact: true });
        const retry = page.getByRole("button", { name: "Try again", exact: true });
        if (action === "tap") await retry.tap();
        else {
          await retry.focus();
          await page.keyboard.press(action);
        }
        await page.getByRole("heading", { name: "Swaps for Miso", exact: true }).waitFor();
        assert.equal(calls, 2);
        assert.equal(await search.inputValue(), "Miso");
        assert.equal(await search.evaluate((el) => el === document.activeElement), action !== "tap", width + " " + action);
      } finally {
        await page.close();
      }
    }
  }
});

test("recipe dialog keeps keyboard focus and opens Cook without forwarding recipe text", { timeout: 60_000 }, async (t) => {
  const path = "/_recipe-dialog-focus-test";
  const preview = await createServer({
    server: { host: "127.0.0.1", port: 4520, strictPort: true },
    plugins: [{
      name: "chef-recipe-dialog-focus-fixture",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          const pathname = req.url?.split("?")[0];
          if (pathname !== path && pathname !== "/substitutions") return next();
          try {
            res.setHeader("Content-Type", "text/html");
            res.end(await server.transformIndexHtml(req.url!, fixture));
          } catch (error) {
            next(error);
          }
        });
      },
    }],
  });
  t.after(() => preview.close());
  await preview.listen();
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const origin = "http://127.0.0.1:4520";
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390 });
    try {
      const lookupRequests: string[] = [];
      await context.route("**/*", (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/api/substitutions") {
          lookupRequests.push(request.url());
          return route.fulfill({ json: { ingredient: null, direct: [], related: [], supportedDietTags: [], suggestion: null } });
        }
        if (url.pathname.startsWith("/api/reviews/recipe/")) return route.fulfill({ json: [] });
        if (url.pathname === "/api/media/sources") return route.fulfill({ json: {} });
        if (url.pathname.startsWith("/api/")) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      await page.goto(origin + path + "?recipe-fixture=dialog");
      const openers = page.getByRole("button", { name: "View Full Recipe", exact: true });
      const open = openers.first();
      const dialog = page.getByRole("dialog", { name: "Fixture pancake", exact: true });
      await open.focus();
      await page.keyboard.press("Enter");
      await dialog.waitFor();
      assert.equal(await dialog.getByRole("heading", { name: "Fixture pancake" }).evaluate((el) => el === document.activeElement), true);
      for (const key of ["Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab"]) {
        await page.keyboard.press(key);
        assert.equal(await dialog.evaluate((el) => el.contains(document.activeElement)), true);
      }
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "View Full Recipe");
      assert.equal(await open.evaluate((el) => el === document.activeElement), true);
      await page.getByRole("heading", { name: "Fixture pancake", exact: true }).click();
      const lookup = dialog.getByRole("link", { name: "Find ingredient substitutions (opens in a new tab)" });
      const [cook] = await Promise.all([context.waitForEvent("page"), lookup.click()]);
      const query = cook.getByLabel("Ingredient to replace", { exact: true });
      await query.waitFor();
      assert.equal(cook.url(), origin + "/substitutions");
      assert.equal(await cook.evaluate(() => window.opener), null);
      assert.equal(await query.inputValue(), "");
      assert.deepEqual(lookupRequests, []);
      assert.equal(await dialog.getByText("Mix the fixture ingredients.").isVisible(), true);
      await cook.close();
      await page.bringToFront();
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "View Full Recipe");
      assert.equal(await open.evaluate((el) => el === document.activeElement), true);
      const second = openers.nth(1);
      await page.waitForFunction(() => document.body.style.pointerEvents !== "none");
      await second.click();
      const external = page.getByRole("dialog", { name: "External cake", exact: true });
      await external.waitFor();
      const externalTitle = external.getByRole("heading", { name: "External cake", exact: true });
      await page.waitForFunction(() => document.activeElement?.textContent === "External cake");
      assert.equal(await externalTitle.evaluate((el) => el === document.activeElement), true);
      assert.equal(await external.getByRole("link", { name: /Find ingredient substitutions/ }).count(), 0);
      // Initial focus can precede registration of the dismissable layer.
      // Wait for its modal pointer lock and the entry animation, then send one real key.
      await page.waitForFunction(() => {
        const layer = document.activeElement?.closest('[role="dialog"]');
        return document.body.style.pointerEvents === "none"
          && layer instanceof HTMLElement
          && layer.style.pointerEvents === "auto"
          && !layer.getAnimations().some((animation) => animation.playState === "running");
      });
      await page.evaluate(() => {
        document.addEventListener("keydown", (event) => {
          if (event.key !== "Escape") return;
          queueMicrotask(() => document.documentElement.dataset.recipeFixtureEscape = event.defaultPrevented ? "handled" : "unhandled");
        }, { capture: true, once: true });
      });
      await externalTitle.press("Escape");
      await page.waitForFunction(() => !!document.documentElement.dataset.recipeFixtureEscape, undefined, { timeout: 3000 });
      assert.equal(await page.locator("html").getAttribute("data-recipe-fixture-escape"), "handled", width + "px external recipe Escape");
      await external.waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "View Full Recipe");
      assert.equal(await second.evaluate((el) => el === document.activeElement), true);
    } finally {
      await context.close();
    }
  }
});
