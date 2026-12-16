import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

const fixture = `<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1">
</head><body><main id="fixture"></main><script type="module" src="/src/pages/substitutions/SubstitutionsPage.browser.fixture.tsx"></script></body></html>`;

test("cook search component at a 390 CSS pixel phone viewport", { timeout: 45_000 }, async (t) => {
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
  await page.route("**/api/substitutions?*", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const q = url.searchParams.get("q");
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
});
