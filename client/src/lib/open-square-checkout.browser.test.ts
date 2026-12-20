/**
 * openSquareCheckout in real Chromium: the helper's own source, run in a page, on a click (a user gesture, as a checkout button is).
 * The unit test fakes `window`; this one checks the two facts about real browsers the helper depends on:
 *  - with `noopener`, window.open returns null even though a window opened (the bundle page's old defect), and
 *  - the helper's popup opens exactly one window, whose `opener` is null, and does not move this tab.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { openSquareCheckout } from "./open-square-checkout";

test("in Chromium: noopener hides a real window, and the helper opens exactly one, cut from its opener", async () => {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.setContent(`<button id="noopener">a</button><button id="helper">b</button><script>
      window.openSquareCheckout = ${openSquareCheckout.toString()};
      document.getElementById("noopener").onclick = () => { window.noopenerResult = window.open("about:blank", "_blank", "noopener,noreferrer"); };
      document.getElementById("helper").onclick = () => { window.helperResult = window.openSquareCheckout("about:blank#checkout", "chefsire-square-checkout"); };
    </script>`);
    const before = page.url();

    const noopenerPage = context.waitForEvent("page");
    await page.click("#noopener");
    await noopenerPage;
    assert.equal(await page.evaluate(() => (window as any).noopenerResult), null, "the old bundle call: null, for a window that opened");

    const popupPage = context.waitForEvent("page");
    await page.click("#helper");
    const popup = await popupPage;
    assert.equal(await page.evaluate(() => (window as any).helperResult !== null), true, "the helper returns the window it opened");
    assert.equal(await popup.evaluate(() => window.opener), null, "the checkout window cannot reach back into ChefSire");
    assert.equal(context.pages().length, 3, "this page, the noopener window, and exactly one checkout window");
    assert.equal(page.url(), before, "this tab did not also go to checkout");
  } finally {
    await browser.close();
  }
});
