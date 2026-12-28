import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { build } from "esbuild";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// GPT's checkout (b) decision: before a visitor signs in or types an address, say that online checkout may not be available, and make
// no live-payment promise. The product page is the first place a buyer meets checkout, so the notice sits under "Buy Now" whenever
// that button can be pressed, and nowhere a product cannot be bought online (where the button already says why).
test("the product page says online checkout may not be available under Buy Now, and only where Buy Now can be pressed", async () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const cache = join(repo, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const temp = mkdtempSync(join(cache, "marketplace-product-notice-"));
  const dom = new JSDOM('<div id="root"></div>', { url: "https://chefsire.test/product/101" });
  const base = { name: "Jar of jam", description: "Plum", price: "8.00", images: [], sellerId: 1, sellerName: "Seller",
    category: "food", productCategory: "pantry", deliveryMethods: [], createdAt: "2026-12-01T00:00:00Z", inventory: 5 };
  const products: Record<string, object> = {
    "101": { ...base, id: 101, shippingEnabled: true },
    "102": { ...base, id: 102, localPickupEnabled: true },
    "103": { ...base, id: 103, shippingEnabled: true, inventory: 0 },
    "104": { ...base, id: 104, inStoreOnly: true },
    "105": { ...base, id: 105, shippingEnabled: true, isSample: true },
  };
  const requests: string[] = [];
  const globals: Record<string, unknown> = {
    window: dom.window, document: dom.window.document, location: dom.window.location, history: dom.window.history,
    navigator: dom.window.navigator, Event: dom.window.Event, PopStateEvent: dom.window.PopStateEvent,
    addEventListener: dom.window.addEventListener.bind(dom.window),
    removeEventListener: dom.window.removeEventListener.bind(dom.window),
    dispatchEvent: dom.window.dispatchEvent.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (url: string) => {
      requests.push(url);
      const id = url.split("/").pop()!;
      return products[id] ? Response.json(products[id]) : Response.json({ error: "not found" }, { status: 404 });
    },
  };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const root = createRoot(dom.window.document.querySelector("#root")!);
  try {
    await build({
      entryPoints: [join(repo, "client/src/pages/marketplace/ProductPage.tsx")], outfile: join(temp, "product.mjs"),
      absWorkingDir: repo, bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
      plugins: [{ name: "product-fixtures", setup(b) {
        b.onResolve({ filter: /hooks\/use-toast$|components\/ui\// }, ({ path }) => ({ path, namespace: "fixture" }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ loader: "js", resolveDir: repo, contents:
          path.endsWith("use-toast") ? "export const useToast=()=>({toast(){}});" :
          `import React from 'react'; ${["Card", "CardContent", "Badge", "Skeleton", "Button"].map(name => `export const ${name}=({children,variant,size,asChild,...p})=>React.createElement('${name === "Button" ? "button" : "div"}',p,children);`).join("\n")}
          export const PolicyImg=({fallback})=>fallback??null;`,
        }));
      } }],
    });
    const { default: ProductPage } = await import(pathToFileURL(join(temp, "product.mjs")).href);
    const { CHECKOUT_AVAILABILITY_NOTICE } = await import(pathToFileURL(join(repo, "shared/checkout-unavailable.ts")).href);
    const doc = dom.window.document;
    const open = async (id: string) => {
      await act(async () => {
        dom.window.history.pushState(null, "", `/product/${id}`);
        dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate"));
      });
      await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    };
    const buyButton = () => [...doc.querySelectorAll("button")].find(el => /Buy Now|Out of Stock|Available In Store Only|Sample Listing|Online Checkout Unavailable/.test(el.textContent ?? ""));
    await act(async () => root.render(React.createElement(ProductPage)));
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });

    for (const id of ["101", "102"]) {
      if (id !== "101") await open(id);
      const button = buyButton();
      assert.equal(button?.textContent?.trim(), "Buy Now", `product ${id} can be bought online: ${doc.body.textContent}`);
      const notices = doc.querySelectorAll("[data-checkout-availability-notice]");
      assert.equal(notices.length, 1, `product ${id}: exactly one availability notice`);
      assert.equal(notices[0].textContent!.trim(), CHECKOUT_AVAILABILITY_NOTICE);
      assert.ok(button!.compareDocumentPosition(notices[0]) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, "the notice is under Buy Now");
      assert.doesNotMatch(doc.body.textContent!, /guarantee|will be charged|payment is live/i, "no live-payment promise");
    }
    for (const [id, label] of [["103", "Out of Stock"], ["104", "Available In Store Only"], ["105", "Sample Listing"]]) {
      await open(id);
      assert.equal(buyButton()?.textContent?.trim(), label, `product ${id}: ${doc.body.textContent}`);
      assert.equal(doc.querySelectorAll("[data-checkout-availability-notice]").length, 0, `product ${id} cannot be bought online, so no notice`);
    }
    assert.deepEqual(requests, ["101", "102", "103", "104", "105"].map(id => `/api/marketplace/products/${id}`),
      "showing the notice asks the server nothing about checkout");
  } finally {
    await act(async () => root.unmount());
    dom.window.close(); rmSync(temp, { recursive: true, force: true });
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
