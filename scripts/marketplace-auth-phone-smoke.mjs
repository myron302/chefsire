import assert from "node:assert/strict";
import { chromium, devices } from "playwright";

// Guest phone layout and auth-link audit only. Never enter or submit credentials.
const origin = "https://chefsire.com";
const checkoutPath = "/checkout?productId=523a4e8f-0fb2-4dac-adec-26a53a4e3ff5&quantity=2";
const start = new URL("/login", origin);
start.searchParams.set("next", checkoutPath);
const browser = await chromium.launch();
const context = await browser.newContext({ ...devices["iPhone 13"], serviceWorkers: "block" });
const failures = [];
const writes = [];
try {
  await context.routeWebSocket("**/*", (ws) => ws.close());
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      writes.push(request.method() + " " + url.pathname);
      return route.abort();
    }
    // Do not contact an OAuth provider or start an auth flow, even as a read.
    if (url.pathname.startsWith("/api/auth/google")) return route.abort();
    const response = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout: 15_000 });
    if (response.status() >= 300 && response.status() < 400) return route.abort();
    return route.fulfill({ response });
  });

  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const verifyNext = (raw, expectedPath) => {
    assert.ok(raw, "Missing URL or link");
    const url = new URL(raw, origin);
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, expectedPath);
    assert.equal(url.searchParams.get("next"), checkoutPath);
  };
  const measure = async (step, control) => {
    await control.waitFor();
    await control.scrollIntoViewIfNeeded();
    const size = await page.evaluate(() => ({
      viewport: innerWidth, dpr: devicePixelRatio, touch: navigator.maxTouchPoints,
      coarse: matchMedia("(pointer: coarse)").matches,
      document: document.documentElement.scrollWidth,
      body: document.body?.scrollWidth ?? 0,
    }));
    const box = await control.boundingBox();
    console.log(JSON.stringify({ step, ...size, x: box?.x, width: box?.width }));
    if (size.viewport !== 390 || !size.touch || !size.coarse) failures.push(step + ": wrong touch viewport");
    if (Math.max(size.document, size.body) > size.viewport + 2) failures.push(step + ": horizontal overflow");
    if (!box || box.x < -1 || box.x + box.width > size.viewport + 1) failures.push(step + ": clipped horizontally");
  };

  const initial = await page.goto(start.href, { waitUntil: "domcontentloaded" });
  assert.ok(initial?.ok(), "Login page request failed");
  verifyNext(page.url(), "/login");
  await measure("login-identifier", page.locator("#email"));
  await measure("login-password", page.locator("#password"));
  await measure("login-submit-visible-not-clicked", page.locator('form button[type="submit"]'));
  const signup = page.getByRole("link", { name: "Claim Your Throne", exact: true });
  await measure("login-signup-link", signup);
  verifyNext(await signup.getAttribute("href"), "/signup");
  await signup.tap();

  const header = page.getByRole("heading", { name: "Join the Royal Court", exact: true });
  await header.waitFor();
  verifyNext(page.url(), "/signup");
  await measure("signup-name", page.locator("#firstName"));
  await measure("signup-email", page.locator("#email"));
  await measure("signup-password", page.locator("#password"));
  await measure("signup-submit-visible-not-clicked", page.locator('form button[type="submit"]'));
  const login = page.getByRole("link", { name: "Enter Your Castle", exact: true });
  await measure("signup-login-link", login);
  verifyNext(await login.getAttribute("href"), "/login");
  await login.tap();

  await page.locator("#email").waitFor();
  verifyNext(page.url(), "/login");
  console.log("Guest login → signup → login preserved the exact intended checkout return. No authentication was attempted.");
  assert.deepEqual(failures, [], "Mobile auth layout checks failed");
} finally {
  await browser.close();
  assert.deepEqual(writes, [], "A page attempted a same-origin write; it was blocked");
}
