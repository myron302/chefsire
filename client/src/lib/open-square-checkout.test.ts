import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { openSquareCheckout, type CheckoutWindowHost } from "./open-square-checkout";

const URL_ = "https://sandbox.square.link/u/abc";

function host(popup: { opener: unknown } | null) {
  const opened: [string, string, string][] = [];
  const assigned: string[] = [];
  const h: CheckoutWindowHost = {
    open: (url, target, features) => { opened.push([url, target, features]); return popup as Window | null; },
    location: { assign: (url) => { assigned.push(url); } },
  };
  return { h, opened, assigned };
}

test("an allowed popup is returned, cut from its opener, and this tab stays put", () => {
  const popup = { opener: "the ChefSire window" };
  const { h, opened, assigned } = host(popup);
  assert.equal(openSquareCheckout(URL_, "chefsire-square-checkout", h), popup);
  assert.deepEqual(opened, [[URL_, "chefsire-square-checkout", "popup,width=520,height=760"]]);
  assert.equal(popup.opener, null);
  assert.deepEqual(assigned, [], "no second trip to Square in this tab");
});

test("a blocked popup sends this tab to checkout instead, and says so by returning null", () => {
  const { h, opened, assigned } = host(null);
  assert.equal(openSquareCheckout(URL_, "x", h), null);
  assert.equal(opened.length, 1);
  assert.deepEqual(assigned, [URL_]);
});

test("the features never include noopener, which makes window.open return null for a window that DID open", () => {
  const { h, opened } = host({ opener: null });
  openSquareCheckout(URL_, "x", h);
  assert.doesNotMatch(opened[0][2], /noopener/);
});

test("every drinks checkout page opens Square through this helper, and none calls window.open itself", () => {
  const pages = ["../pages/drinks/bundle-detail.tsx", "../pages/drinks/collection-detail.tsx", "../pages/drinks/hooks/usePrimaryOfferCheckout.ts"];
  for (const page of pages) {
    const source = readFileSync(new URL(page, import.meta.url), "utf8");
    assert.ok(source.includes("openSquareCheckout("), `${page} uses the helper`);
    assert.equal(/window\.open\(/.test(source), false, `${page} calls window.open directly`);
  }
  // The offer cards must not announce a popup that the browser blocked.
  const hook = readFileSync(new URL("../pages/drinks/hooks/usePrimaryOfferCheckout.ts", import.meta.url), "utf8");
  assert.equal((hook.match(/openSquareCheckout\(/g) ?? []).length, 2);
  assert.equal((hook.match(/REDIRECTING_MESSAGE/g) ?? []).length >= 3, true, "declared once and used on both paths");
});
