/**
 * The wedding vendor application at /services/vendor-listing says "You're on the list!" only when the server stored it.
 *
 * Why this exists (2026-12-27, `…KhTAdu`). The page posted its form as it stood, which the server refused every time (`agreeToTerms`
 * for `agree`, blank optional fields, string prices, a years range), and it showed the success screen whatever the answer was: the
 * failure branch was written for "the API is not wired yet". Vendors were told they had applied, and nothing was kept. The server half
 * is held by server/routes/wedding-vendor-listing-submit.postgres.test.ts; this is the page.
 *
 *  S1  the real page in Chromium at 390 and 1280 px, filled the way a vendor fills it (required fields, one optional field left with a
 *      value the server refuses, then corrected):
 *      - a refused field is named beside the button and nothing is sent;
 *      - a 400, a 500 and a dropped connection each come from exactly one request, show a message beside the button, show no success
 *        screen, and leave the button usable;
 *      - so does every 2xx that does not say the listing was stored as pending: not JSON, `ok: false`, no id, another status (GPT on
 *        #2003); after any answer but a 400 the message says not to resend yet and whom to ask, never "try again";
 *      - an affirmative 200 shows the success screen after exactly one more request; it says "pending review" and that no payment or
 *        subscription has started, and promises no badge, publication or quote requests;
 *      - every request sent is exactly `vendorListingRequestBody` of the form, so the body is the one the server suite proves accepted.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { vendorListingRequestBody, type VendorListingForm } from "../../../../shared/wedding-vendor-listing";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const ORIGIN = "https://chefsire.test";
// The width check needs the real stylesheet: unstyled, the page's grids and spacing never apply (Greptile on #2003, as on #1899). So
// this loads the BUILT client's CSS, as CI builds it before this step, and is skipped (which run-ci-batch fails) when there is none.
const ASSETS = path.join(ROOT, "dist", "public", "assets");
const CSS = fs.existsSync(ASSETS) ? fs.readdirSync(ASSETS).filter((f) => f.endsWith(".css")).map((f) => fs.readFileSync(path.join(ASSETS, f), "utf8")).join("\n") : "";
if (!CSS) console.log("# dist/public/assets has no stylesheet (run `npm run build` first) -- S1 skipped");
const browserTest = CSS ? test : test.skip;
const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>`;
const SUCCESS = /application received/i;
// Promises the success screen used to make that nothing behind it keeps (GPT on #2003): none may come back.
const NOT_PROMISED = [/verification badge/i, /goes live/i, /accepting quote requests/i, /on the list/i, /our team will be in touch/i];

async function bundle(entry: string) {
  const esbuild = await import("esbuild");
  const built = await esbuild.build({
    stdin: { contents: entry, resolveDir: path.join(ROOT, "client/src"), loader: "tsx" },
    bundle: true, write: false, format: "iife", jsx: "automatic", platform: "browser",
    alias: { "@": path.join(ROOT, "client/src"), "@shared": path.join(ROOT, "shared") },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" }, logLevel: "silent",
    loader: { ".png": "dataurl", ".svg": "dataurl", ".jpg": "dataurl", ".webp": "dataurl" },
  });
  return built.outputFiles[0].text;
}

browserTest("S1: the vendor application shows success only on a stored answer, and sends the body the server accepts, at 390 and 1280 px", async () => {
  const script = await bundle(`
    import React from "react";
    import { createRoot } from "react-dom/client";
    import VendorListingPage from "@/pages/services/vendor-listing";
    createRoot(document.getElementById("root")).render(React.createElement(VendorListingPage));
  `);
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    for (const width of [390, 1280]) {
      const where = `${width}px`;
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const sent: unknown[] = [];
      type Answer = "400" | "500" | "abort" | "ok" | "html" | "notOk" | "noId" | "published";
      let answer: Answer = "400";
      await page.route("**/*", async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
        if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: CSS });
        if (url.pathname === "/api/wedding/vendor-listings" && req.method() === "POST") {
          sent.push(JSON.parse(req.postData() ?? "null"));
          if (answer === "abort") return route.abort("failed");
          if (answer === "400") return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ ok: false, error: "bad" }) });
          if (answer === "500") return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: "Server error" }) });
          // 2xx answers that do not say the application was stored as pending (GPT on #2003): each is ambiguous, never success.
          if (answer === "html") return route.fulfill({ contentType: "text/html", body: "<!doctype html><p>proxy page</p>" });
          if (answer === "notOk") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: false, listing: { id: 7, status: "pending" } }) });
          if (answer === "noId") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, listing: { id: null, status: "pending" } }) });
          if (answer === "published") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, listing: { id: 7, status: "published" } }) });
          return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, listing: { id: 7, status: "pending" } }) });
        }
        if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
        return route.fulfill({ contentType: "text/html", body: PAGE });
      });
      await page.goto(`${ORIGIN}/services/vendor-listing`);

      // Step 1, as a vendor fills it. The phone is too short for the server, so the page must name it before sending anything.
      const form: VendorListingForm = {
        businessName: "Canary Blooms", contactName: "", email: "hello@blooms.example", phone: "555", website: "", instagramHandle: "",
        category: "florist", city: "Hartford", state: "CT", description: "", minPrice: "1500", maxPrice: "", yearsInBusiness: "",
        agreeToTerms: true,
      };
      await page.getByPlaceholder("e.g., Bella Vista Catering").waitFor({ timeout: 15_000 });
      const styled = await page.evaluate(`getComputedStyle(document.querySelector("#listing-form")).marginBottom`);
      assert.notEqual(styled, "0px", `${where}: the built stylesheet is applied`);
      await page.getByPlaceholder("e.g., Bella Vista Catering").fill(form.businessName);
      await page.getByPlaceholder("hello@yourbusiness.com").fill(form.email);
      await page.getByPlaceholder("(555) 000-0000").fill(form.phone);
      await page.locator("#listing-form").getByRole("combobox").first().click();
      await page.getByRole("option", { name: "Florist / Décor" }).click();
      await page.getByPlaceholder("e.g., Hartford").fill(form.city);
      await page.getByPlaceholder("e.g., CT").fill(form.state);
      await page.getByRole("button", { name: /next: services & pricing/i }).click();
      await page.getByPlaceholder("e.g., 1500").fill(form.minPrice);
      await page.getByRole("button", { name: /next: choose plan/i }).click();
      await page.locator("#vendor-terms").check();

      const submit = page.locator('[data-testid="button-submit-vendor-listing"]');
      const problem = page.locator('[data-testid="text-vendor-listing-problem"]');
      const success = page.getByRole("heading", { name: SUCCESS });

      await submit.click();
      await problem.waitFor({ timeout: 5_000 });
      assert.match(await problem.innerText(), /phone/i, `${where}: the refused field is named`);
      assert.equal(sent.length, 0, `${where}: nothing is sent while a field would be refused`);

      // Corrected the way the message says: left blank.
      await page.getByRole("button", { name: /^back$/i }).click();
      await page.getByRole("button", { name: /^back$/i }).click();
      await page.getByPlaceholder("(555) 000-0000").fill("");
      form.phone = "";
      await page.getByRole("button", { name: /next: services & pricing/i }).click();
      await page.getByRole("button", { name: /next: choose plan/i }).click();
      assert.equal(await page.locator("#vendor-terms").isChecked(), true, `${where}: the terms stay ticked`);

      const UNCONFIRMED = /couldn't confirm that your application was saved/i;
      for (const [kind, words] of [["400", /couldn't accept these details/i], ["500", UNCONFIRMED], ["abort", UNCONFIRMED], ["html", UNCONFIRMED],
        ["notOk", UNCONFIRMED], ["noId", UNCONFIRMED], ["published", UNCONFIRMED]] as const) {
        answer = kind;
        const before = sent.length;
        await submit.click();
        await page.waitForFunction((src) => new RegExp(src, "i").test(document.querySelector('[data-testid="text-vendor-listing-problem"]')?.textContent ?? ""), words.source, { timeout: 5_000 });
        assert.equal(sent.length, before + 1, `${where}: a ${kind} answer came from exactly one request`);
        assert.equal(await success.count(), 0, `${where}: no success screen after a ${kind}`);
        assert.equal(await problem.getAttribute("role"), "alert", `${where}: the ${kind} message is announced`);
        assert.equal(await submit.isEnabled(), true, `${where}: the button works again after a ${kind}`);
        if (kind !== "400") {
          // It may already be stored: the page must not invite an immediate resend, and must say how to find out.
          const text = await problem.innerText();
          assert.doesNotMatch(text, /try again/i, `${where}: a ${kind} answer invites a resend: ${text}`);
          assert.match(text, /don't send it again yet/i, `${where}: a ${kind} answer says not to resend`);
          assert.match(text, /vendors@chefsire\.com/, `${where}: a ${kind} answer says whom to ask`);
        }
        // The message's words are on screen, and the page does not scroll sideways while it shows.
        const fit = await page.evaluate(`(() => {
          const el = document.querySelector('[data-testid="text-vendor-listing-problem"]');
          const range = document.createRange(); range.selectNodeContents(el);
          const rects = [...range.getClientRects()];
          return { viewport: window.innerWidth, scroll: document.documentElement.scrollWidth,
            left: Math.min(...rects.map((x) => x.left)), right: Math.max(...rects.map((x) => x.right)) };
        })()`) as { viewport: number; scroll: number; left: number; right: number };
        assert.ok(fit.left >= 0 && fit.right <= fit.viewport && fit.scroll <= fit.viewport, `${where}: the ${kind} message runs off screen (${JSON.stringify(fit)})`);
      }

      answer = "ok";
      const before = sent.length;
      await submit.click();
      await success.waitFor({ timeout: 5_000 });
      assert.equal(sent.length, before + 1, `${where}: one request for the stored answer`);
      const received = await page.locator('[data-testid="text-vendor-listing-received"]').innerText();
      assert.match(received, /pending review/i, `${where}: the success screen says the application is pending review`);
      assert.match(received, /no payment or subscription has started/i, `${where}: and that no plan has started`);
      const screen = await page.locator("body").innerText();
      for (const promise of NOT_PROMISED) assert.doesNotMatch(screen, promise, `${where}: the success screen still promises ${promise}`);

      // The default plan on the page is "featured". Every request carried exactly the builder's body for the corrected form.
      const expected = vendorListingRequestBody(form, "featured");
      assert.deepEqual(expected, { plan: "featured", agree: true, businessName: "Canary Blooms", email: "hello@blooms.example", category: "florist", city: "Hartford", state: "CT", minPrice: 1500 });
      for (const [i, body] of sent.entries()) assert.deepEqual(body, expected, `${where}: request ${i + 1} is the builder's body`);
      const layout = await page.evaluate(`({ viewport: window.innerWidth, scroll: document.documentElement.scrollWidth })`) as { viewport: number; scroll: number };
      assert.ok(layout.scroll <= layout.viewport, `${where}: the page scrolls sideways (${layout.scroll} > ${layout.viewport})`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
