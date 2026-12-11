import assert from "node:assert/strict";
import { chromium, devices } from "playwright";

// CHE-8 public launch smoke: a real phone-width browser, no orders or payments.
const origin = "https://chefsire.com";
const productId = "523a4e8f-0fb2-4dac-adec-26a53a4e3ff5";
const expectedSubtotal = "$21.98";
const browser = await chromium.launch();
const context = await browser.newContext({
  ...devices["iPhone 13"],
  serviceWorkers: "block",
});
const writeAttempts = [];
const layoutFailures = [];
try {
  await context.routeWebSocket("**/*", (ws) => ws.close());
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      writeAttempts.push(request.method() + " " + url.pathname);
      return route.abort();
    }
    // Browser routing callbacks do not see every hop of a native redirect.
    // Fetch only the intercepted URL, do not follow redirects, and do not send
    // a redirect response back to Chromium where it could follow that hop.
    const response = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout: 15_000 });
    if (response.status() >= 300 && response.status() < 400) return route.abort();
    return route.fulfill({ response });
  });

  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const measure = async (step, target) => {
    await target.scrollIntoViewIfNeeded();
    const size = await page.evaluate(() => ({
      viewport: window.innerWidth,
      deviceScaleFactor: window.devicePixelRatio,
      touchPoints: navigator.maxTouchPoints,
      coarse: window.matchMedia("(pointer: coarse)").matches,
      document: document.documentElement.scrollWidth,
      body: document.body?.scrollWidth ?? 0,
    }));
    const box = await target.boundingBox();
    console.log(JSON.stringify({ step, ...size, targetX: box?.x, targetWidth: box?.width }));
    if (size.viewport !== 390 || !size.touchPoints || !size.coarse) {
      layoutFailures.push(step + ": missing 390px touch viewport");
    }
    if (Math.max(size.document, size.body) > size.viewport + 2) {
      layoutFailures.push(step + ": horizontal overflow");
    }
    if (!box || box.x < -1 || box.x + box.width > size.viewport + 1) {
      layoutFailures.push(step + ": horizontally clipped control");
    }
  };
  const observeURL = (pathname, params = {}) => {
    const now = new URL(page.url());
    assert.equal(now.origin, origin);
    assert.equal(now.pathname, pathname);
    for (const [key, val] of Object.entries(params)) {
      assert.equal(now.searchParams.get(key), val);
    }
  };

  const landing = await page.goto(origin + "/marketplace", { waitUntil: "domcontentloaded" });
  assert.ok(landing?.ok(), "Marketplace request failed");
  const search = page.getByPlaceholder("Search products, chefs, or stores...");
  await search.waitFor();
  observeURL("/store");
  await measure("store-search", search);

  // Stay on the user-facing journey; never navigate directly to checkout.
  await search.fill("cookies");
  const product = page.getByRole("heading", { level: 3, name: /\bcookies\b/i });
  await product.first().waitFor();
  assert.equal(await product.count(), 1, "Expected one identifiable cookies listing");
  await product.tap();
  const buy = page.getByRole("button", { name: "Buy Now", exact: true });
  await buy.waitFor();
  observeURL("/product/" + productId);
  const increase = page.getByRole("button", { name: "Increase quantity", exact: true });
  await measure("product-quantity", increase);
  await increase.tap();
  await measure("product-buy-now", buy);
  await buy.tap();

  const shipping = page.locator("#shipping");
  const pickup = page.locator("#pickup");
  const pay = page.getByRole("button", { name: "Continue to Payment", exact: true });
  await pay.waitFor();
  observeURL("/checkout", { productId, quantity: "2" });
  assert.ok(await page.getByText(expectedSubtotal, { exact: true }).count(), "Expected two cookies at $21.98");
  assert.ok(await shipping.isVisible(), "Shipping choice is not visible");
  await measure("checkout-pickup", pickup);
  await pickup.tap();
  assert.equal(await pickup.getAttribute("data-state"), "checked", "Pickup should be selectable by touch");
  await measure("checkout-payment-cta", pay);
  assert.ok(await pay.isEnabled(), "Payment entry CTA should be enabled without clicking it");
  // STOP HERE. The CTA creates an order. Do not click it.
  assert.deepEqual(layoutFailures, [], "Mobile layout checks failed");
} finally {
  await browser.close();
  assert.deepEqual(writeAttempts, [], "A page attempted a same-origin write; it was blocked");
}
