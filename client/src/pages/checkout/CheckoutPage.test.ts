import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import { build } from "esbuild";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

test("checkout isolates orders by buyer/product/quantity and ignores obsolete product responses", async () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const cache = join(repo, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const temp = mkdtempSync(join(cache, "marketplace-checkout-"));
  const dom = new JSDOM('<div id="root"></div>', { url: "https://chefsire.test/checkout?productId=first&quantity=1" });
  const session = { user: { id: "buyer-one" } };
  const orders: any[] = [];
  let resolveSlow!: (response: Response) => void;
  let slowSignal: AbortSignal | undefined;
  let resolveOrder!: (response: Response) => void;
  const product = (id: string) => ({ id, name: `Product ${id}`, price: "10.00", inventory: 20, localPickupEnabled: true });
  const globals: Record<string, unknown> = {
    window: dom.window, document: dom.window.document, location: dom.window.location, history: dom.window.history,
    Event: dom.window.Event,
    addEventListener: dom.window.addEventListener.bind(dom.window),
    removeEventListener: dom.window.removeEventListener.bind(dom.window),
    dispatchEvent: dom.window.dispatchEvent.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
    __marketplaceCheckoutTest: { session },
    fetch: async (url: string, options?: RequestInit) => {
      if (url === "/api/orders/checkout") {
        const body = JSON.parse(String(options?.body));
        orders.push(body);
        if (body.productId === "pending-order") return new Promise<Response>(resolve => { resolveOrder = resolve; });
        return Response.json({ ok: true, order: { id: `order-${orders.length}`, totalAmount: "10.00" } });
      }
      const id = url.split("/").pop()!;
      if (id === "slow") {
        slowSignal = options?.signal as AbortSignal;
        return new Promise<Response>(resolve => { resolveSlow = resolve; });
      }
      return Response.json(product(id));
    },
  };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const root = createRoot(dom.window.document.querySelector("#root")!);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    await build({
      entryPoints: [join(repo, "client/src/pages/checkout/CheckoutPage.tsx")], outfile: join(temp, "checkout.mjs"),
      absWorkingDir: repo, bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
      plugins: [{ name: "checkout-fixtures", setup(b) {
        b.onResolve({ filter: /contexts\/UserContext$|hooks\/use-toast$|components\/SquarePaymentForm$|components\/ui\// }, ({ path }) => ({ path, namespace: "fixture" }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ loader: "js", resolveDir: repo, contents:
          path.endsWith("UserContext") ? "export const useUser=()=>globalThis.__marketplaceCheckoutTest.session;" :
          path.endsWith("use-toast") ? "export const useToast=()=>({toast(){}});" :
          path.endsWith("SquarePaymentForm") ? `import React from 'react'; export default p=>React.createElement('div',{'data-payment-order':p.orderId});` :
          `import React from 'react'; ${["Card", "CardContent", "CardHeader", "CardTitle", "Button", "Input", "Label", "RadioGroup", "RadioGroupItem"].map(name => `export const ${name}=({children,onValueChange,...p})=>React.createElement('${name === "Button" ? "button" : name === "Input" ? "input" : "div"}',p,children);`).join("\n")}
          // The product picture's render rule has its own Chromium test (pages/store/product-image.browser.test.ts); these products have none.
          export const PolicyImg=({fallback})=>fallback??null;`,
        }));
      } }],
    });
    const { default: Checkout } = await import(pathToFileURL(join(temp, "checkout.mjs")).href);
    const render = () => React.createElement(QueryClientProvider, { client }, React.createElement(Checkout));
    const advance = async () => {
      const button = [...dom.window.document.querySelectorAll("button")].find(el => el.textContent === "Continue to Payment");
      assert.ok(button, "new purchase must begin at details instead of reusing a prior payment form");
      await act(async () => button.click());
    };
    const navigate = async (search: string) => {
      await act(async () => dom.window.history.pushState(null, "", `/checkout?${search}`));
    };
    const payment = () => dom.window.document.querySelector("[data-payment-order]");
    await act(async () => root.render(render()));
    await advance();
    assert.equal(payment()?.getAttribute("data-payment-order"), "order-1");
    await act(async () => root.render(render()));
    assert.equal(payment()?.getAttribute("data-payment-order"), "order-1", "ordinary rerenders preserve the current order");

    await navigate("productId=first&quantity=2");
    assert.ok(!payment(), "quantity navigation must discard the prior payment form immediately");
    await advance();
    assert.equal(orders[1].quantity, 2);
    assert.notEqual(orders[1].checkoutIdempotencyKey, orders[0].checkoutIdempotencyKey);
    await navigate("productId=second&quantity=1");
    assert.ok(!payment());
    assert.match(dom.window.document.body.textContent!, /Product second/);
    await advance();
    session.user = { id: "buyer-two" };
    await act(async () => root.render(render()));
    assert.ok(!payment(), "another buyer must never inherit a payment form");
    await advance();
    assert.notEqual(orders[3].checkoutIdempotencyKey, orders[2].checkoutIdempotencyKey);

    await navigate("productId=slow&quantity=1");
    await navigate("productId=current&quantity=1");
    await act(async () => resolveSlow(Response.json(product("slow"))));
    assert.match(dom.window.document.body.textContent!, /Product current/);
    assert.doesNotMatch(dom.window.document.body.textContent!, /Product slow/);
    assert.equal(slowSignal?.aborted, true, "obsolete product GET is canceled");
    assert.equal(orders.length, 4, "navigation never creates or pays for another order");

    await navigate("productId=pending-order&quantity=1");
    await advance();
    await navigate("productId=last&quantity=1");
    await act(async () => resolveOrder(Response.json({ ok: true, order: { id: "obsolete-order", totalAmount: "10.00" } })));
    assert.ok(!payment(), "a late order response cannot reopen a previous checkout");
    assert.match(dom.window.document.body.textContent!, /Product last/);
    assert.equal(orders.length, 5, "the uncertain order request is never automatically replayed");
  } finally {
    await act(async () => root.unmount());
    client.clear(); dom.window.close(); rmSync(temp, { recursive: true, force: true });
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

// The new-commerce gate (server/lib/new-commerce-gate.ts) refuses a new order with 503 CHECKOUT_NOT_AVAILABLE before writing anything,
// and answers every retry the same way. The page must say so plainly, keep saying it, and stop offering the click. Any other failure,
// including a 503 with another code, keeps today's retryable "Failed to create order".
test("a typed CHECKOUT_NOT_AVAILABLE refusal is shown on the page, says nothing was charged, and is not offered again", async () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const cache = join(repo, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const temp = mkdtempSync(join(cache, "marketplace-checkout-unavailable-"));
  const dom = new JSDOM('<div id="root"></div>', { url: "https://chefsire.test/checkout?productId=refused&quantity=1" });
  const fixture = { session: { user: { id: "buyer-one" } }, toasts: [] as any[] };
  const orders: any[] = [];
  const globals: Record<string, unknown> = {
    window: dom.window, document: dom.window.document, location: dom.window.location, history: dom.window.history,
    Event: dom.window.Event,
    addEventListener: dom.window.addEventListener.bind(dom.window),
    removeEventListener: dom.window.removeEventListener.bind(dom.window),
    dispatchEvent: dom.window.dispatchEvent.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
    __marketplaceCheckoutTest: fixture,
    fetch: async (url: string, options?: RequestInit) => {
      if (url === "/api/orders/checkout") {
        const body = JSON.parse(String(options?.body));
        orders.push(body);
        if (body.productId === "wrong-status") {
          // The code alone is not the refusal: only the gate's 503 carries it.
          return Response.json({ ok: false, code: "CHECKOUT_NOT_AVAILABLE", error: "Something else went wrong" }, { status: 500 });
        }
        if (body.productId === "refused") {
          return Response.json({ ok: false, code: "CHECKOUT_NOT_AVAILABLE", error: "Checkout isn't available right now. Nothing was charged." }, { status: 503 });
        }
        return Response.json({ ok: false, code: "PAYMENT_PROVIDER_UNAVAILABLE", error: "Marketplace payment capture cannot be verified" }, { status: 503 });
      }
      const id = url.split("/").pop()!;
      return Response.json({ id, name: `Product ${id}`, price: "10.00", inventory: 20, localPickupEnabled: true });
    },
  };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const root = createRoot(dom.window.document.querySelector("#root")!);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    await build({
      entryPoints: [join(repo, "client/src/pages/checkout/CheckoutPage.tsx")], outfile: join(temp, "checkout.mjs"),
      absWorkingDir: repo, bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
      plugins: [{ name: "checkout-fixtures", setup(b) {
        b.onResolve({ filter: /contexts\/UserContext$|hooks\/use-toast$|components\/SquarePaymentForm$|components\/ui\// }, ({ path }) => ({ path, namespace: "fixture" }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ loader: "js", resolveDir: repo, contents:
          path.endsWith("UserContext") ? "export const useUser=()=>globalThis.__marketplaceCheckoutTest.session;" :
          path.endsWith("use-toast") ? "export const useToast=()=>({toast(t){globalThis.__marketplaceCheckoutTest.toasts.push(t);}});" :
          path.endsWith("SquarePaymentForm") ? `import React from 'react'; export default p=>React.createElement('div',{'data-payment-order':p.orderId});` :
          `import React from 'react'; ${["Card", "CardContent", "CardHeader", "CardTitle", "Button", "Input", "Label", "RadioGroup", "RadioGroupItem"].map(name => `export const ${name}=({children,onValueChange,...p})=>React.createElement('${name === "Button" ? "button" : name === "Input" ? "input" : "div"}',p,children);`).join("\n")}
          export const PolicyImg=({fallback})=>fallback??null;`,
        }));
      } }],
    });
    const { default: Checkout } = await import(pathToFileURL(join(temp, "checkout.mjs")).href);
    const render = () => React.createElement(QueryClientProvider, { client }, React.createElement(Checkout));
    const text = () => dom.window.document.body.textContent!;
    const button = (label: string) => [...dom.window.document.querySelectorAll("button")].find(el => el.textContent === label);

    await act(async () => root.render(render()));
    await act(async () => button("Continue to Payment")!.click());
    assert.equal(orders.length, 1);
    const notice = dom.window.document.querySelector("[data-checkout-unavailable]");
    assert.ok(notice, `the refusal must stay on the page, not only in a toast: ${text()}`);
    assert.equal(notice.getAttribute("role"), "status");
    assert.equal(notice.textContent, "Checkout isn't available right now. Nothing was charged. No order was placed.");
    assert.ok(!button("Continue to Payment"), "the page must not offer the click the server just refused");
    const refused = button("Checkout unavailable");
    assert.ok(refused, text());
    assert.equal(refused.disabled, true);
    assert.ok(!dom.window.document.querySelector("[data-payment-order]"), "no payment form for a refused checkout");
    assert.equal(fixture.toasts.length, 1);
    assert.equal(fixture.toasts[0].title, "Checkout isn't available");
    assert.equal(fixture.toasts[0].description, "Checkout isn't available right now. Nothing was charged. No order was placed.");
    assert.doesNotMatch(JSON.stringify(fixture.toasts), /fail/i, "a refusal before anything was written is not a failed order");
    await act(async () => refused.click());
    assert.equal(orders.length, 1, "the refused checkout is never sent again");

    // Control: a different 503 is not the gate's refusal, and keeps the retryable failure it had before.
    // wouter patches `history.pushState` once per process, on the first test's window; announce this one as the browser would.
    await act(async () => {
      dom.window.history.pushState(null, "", "/checkout?productId=other&quantity=1");
      dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate"));
    });
    assert.ok(!dom.window.document.querySelector("[data-checkout-unavailable]"), "a new checkout starts without the old refusal");
    await act(async () => button("Continue to Payment")!.click());
    assert.equal(orders.length, 2);
    assert.ok(!dom.window.document.querySelector("[data-checkout-unavailable]"), "only the typed code is the gate's refusal");
    assert.equal(button("Continue to Payment")?.disabled, false, "another failure stays retryable");
    assert.equal(fixture.toasts.at(-1).title, "Failed to create order");

    await act(async () => {
      dom.window.history.pushState(null, "", "/checkout?productId=wrong-status&quantity=1");
      dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate"));
    });
    await act(async () => button("Continue to Payment")!.click());
    assert.equal(orders.length, 3);
    assert.ok(!dom.window.document.querySelector("[data-checkout-unavailable]"), "the code with another status is not the gate's refusal");
    assert.equal(button("Continue to Payment")?.disabled, false);
    assert.equal(fixture.toasts.at(-1).title, "Failed to create order");
  } finally {
    await act(async () => root.unmount());
    client.clear(); dom.window.close(); rmSync(temp, { recursive: true, force: true });
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

// GPT's checkout (b) decision: before the visitor signs in or types an address, the page says online checkout may not be available,
// and promises no live payment. A signed-out visitor reaches this page (the login redirect comes only at "Continue to Payment"), so the
// notice is checked signed out, before any click, and must come before the first address field.
test("before sign-in or an address, checkout says online checkout may not be available and promises no live payment", async () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const cache = join(repo, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const temp = mkdtempSync(join(cache, "marketplace-checkout-notice-"));
  const dom = new JSDOM('<div id="root"></div>', { url: "https://chefsire.test/checkout?productId=shipped&quantity=1" });
  const fixture = { session: { user: null } };
  const requests: string[] = [];
  const globals: Record<string, unknown> = {
    window: dom.window, document: dom.window.document, location: dom.window.location, history: dom.window.history,
    Event: dom.window.Event,
    addEventListener: dom.window.addEventListener.bind(dom.window),
    removeEventListener: dom.window.removeEventListener.bind(dom.window),
    dispatchEvent: dom.window.dispatchEvent.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
    __marketplaceCheckoutTest: fixture,
    fetch: async (url: string) => {
      requests.push(url);
      const id = url.split("/").pop()!;
      return Response.json({ id, name: `Product ${id}`, price: "10.00", inventory: 20, shippingEnabled: true, shippingCost: "4.00" });
    },
  };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const root = createRoot(dom.window.document.querySelector("#root")!);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    await build({
      entryPoints: [join(repo, "client/src/pages/checkout/CheckoutPage.tsx")], outfile: join(temp, "checkout.mjs"),
      absWorkingDir: repo, bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
      plugins: [{ name: "checkout-fixtures", setup(b) {
        b.onResolve({ filter: /contexts\/UserContext$|hooks\/use-toast$|components\/SquarePaymentForm$|components\/ui\// }, ({ path }) => ({ path, namespace: "fixture" }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ loader: "js", resolveDir: repo, contents:
          path.endsWith("UserContext") ? "export const useUser=()=>globalThis.__marketplaceCheckoutTest.session;" :
          path.endsWith("use-toast") ? "export const useToast=()=>({toast(){}});" :
          path.endsWith("SquarePaymentForm") ? `import React from 'react'; export default p=>React.createElement('div',{'data-payment-order':p.orderId});` :
          `import React from 'react'; ${["Card", "CardContent", "CardHeader", "CardTitle", "Button", "Input", "Label", "RadioGroup", "RadioGroupItem"].map(name => `export const ${name}=({children,onValueChange,...p})=>React.createElement('${name === "Button" ? "button" : name === "Input" ? "input" : "div"}',p,children);`).join("\n")}
          export const PolicyImg=({fallback})=>fallback??null;`,
        }));
      } }],
    });
    const { default: Checkout } = await import(pathToFileURL(join(temp, "checkout.mjs")).href);
    const { CHECKOUT_AVAILABILITY_NOTICE } = await import(pathToFileURL(join(repo, "shared/checkout-unavailable.ts")).href);
    assert.equal(CHECKOUT_AVAILABILITY_NOTICE, "Online checkout may not be available yet. If it isn't, nothing is charged.");
    await act(async () => root.render(React.createElement(QueryClientProvider, { client }, React.createElement(Checkout))));
    const doc = dom.window.document;
    const notices = doc.querySelectorAll("[data-checkout-availability-notice]");
    assert.equal(notices.length, 1, `exactly one availability notice on the details step: ${doc.body.textContent}`);
    const notice = notices[0];
    assert.equal(notice.textContent, CHECKOUT_AVAILABILITY_NOTICE);
    const heading = doc.querySelector("h1");
    assert.equal(heading?.textContent, "Checkout");
    assert.ok(heading!.compareDocumentPosition(notice) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, "the notice is under the heading");
    const firstField = doc.querySelector("input");
    assert.ok(firstField, "the shipping address form is on the page for a signed-out visitor");
    assert.ok(notice.compareDocumentPosition(firstField!) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, "the notice comes before any address field");
    // No live-payment promise anywhere on the details step.
    assert.doesNotMatch(doc.body.textContent!, /guarantee|will be charged|instant(ly)? (paid|confirmed)|payment is live/i);
    // GPT, 2026-12-26 04:36 ET: the processor is named only conditionally, with no card-security promise.
    const { CHECKOUT_PROVIDER_NOTE } = await import(pathToFileURL(join(repo, "shared/checkout-unavailable.ts")).href);
    assert.equal(CHECKOUT_PROVIDER_NOTE, "When online checkout is available, payments are processed by Square.");
    const providerNotes = doc.querySelectorAll("[data-checkout-provider-note]");
    assert.equal(providerNotes.length, 1);
    assert.equal(providerNotes[0].textContent!.trim(), CHECKOUT_PROVIDER_NOTE);
    assert.doesNotMatch(doc.body.textContent!, /secure (checkout|payment)/i, "no unconditional security promise on the details step");
    assert.deepEqual(requests, ["/api/marketplace/products/shipped"], "showing the notice asks the server nothing about checkout");
  } finally {
    await act(async () => root.unmount());
    client.clear(); dom.window.close(); rmSync(temp, { recursive: true, force: true });
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
