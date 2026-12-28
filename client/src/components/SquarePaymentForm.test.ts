import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

// @square/web-sdk resolves `window.Square` once per process and keeps it, so every test here installs the same object and points
// its `payments` at the current test's fixture.
let currentPayments: (applicationId: string) => unknown = () => assert.fail("no Square fixture installed");
const squareStub = { payments: (applicationId: string) => currentPayments(applicationId) };

test("Marketplace awaits the Square SDK, mounts the card once, and accepts only completed capture", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://chefsire.test/checkout" });
  const globals = {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (url: string, options?: RequestInit) => {
      if (url === "/api/payments/square-config") {
        return Response.json({ config: { applicationId: "sandbox-sq0idb-fixture", locationId: "test-location" } });
      }
      assert.equal(url, "/api/payments/create-payment");
      assert.equal(options?.method, "POST");
      assert.deepEqual(JSON.parse(String(options?.body)), { orderId: "order-fixture", sourceId: "fixture-token" });
      calls++;
      return Response.json({ ok: true, payment: { status: calls === 1 ? "APPROVED" : "COMPLETED" } });
    },
  };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  let calls = 0;
  let attachments = 0;
  let destroys = 0;
  let successes = 0;
  Object.assign(dom.window, { Square: squareStub });
  currentPayments = (applicationId: string) => {
        assert.equal(applicationId, "sandbox-sq0idb-fixture");
        return {
          async card() {
            return {
              async attach(element: HTMLElement) {
                assert.ok(element.isConnected, "the SDK must receive a mounted container");
                attachments++;
                element.append(dom.window.document.createElement("input"));
              },
              async tokenize() { return { status: "OK", token: "fixture-token" }; },
              async destroy() { destroys++; },
            };
          },
        };
  };
  const root = createRoot(dom.window.document.querySelector("#root")!);
  try {
    const { default: SquarePaymentForm } = await import("./SquarePaymentForm");
    await act(async () => root.render(React.createElement(SquarePaymentForm, {
      orderId: "order-fixture", amount: 10, onPaymentSuccess: () => successes++,
    })));
    for (let i = 0; i < 30 && attachments === 0; i++) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    }
    assert.equal(attachments, 1);
    const pay = dom.window.document.querySelector("button")!;
    assert.equal(pay.disabled, false);
    await act(async () => { pay.click(); pay.click(); });
    assert.equal(calls, 1);
    assert.equal(successes, 0);
    await act(async () => pay.click());
    assert.equal(calls, 2);
    assert.equal(successes, 1);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
  assert.equal(destroys, 1);
});

// /api/payments/create-payment answers 503 CHECKOUT_NOT_AVAILABLE when the new-commerce gate refuses a FRESH capture, before Square is
// sent anything. That is not a failed payment, and Pay must not be offered again: the gate answers every retry the same way.
// Any other refusal (here PAYMENT_PROVIDER_UNAVAILABLE, also a 503) keeps the retryable "Payment failed" it had before.
test("a typed CHECKOUT_NOT_AVAILABLE refusal says the card was not charged and turns Pay off; other refusals stay retryable", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://chefsire.test/checkout" });
  const answers = [
    { status: 503, body: { ok: false, code: "PAYMENT_PROVIDER_UNAVAILABLE", error: "Marketplace payment capture cannot be verified" } },
    { status: 503, body: { ok: false, code: "CHECKOUT_NOT_AVAILABLE", error: "Checkout isn't available right now. Nothing was charged." } },
  ];
  let calls = 0;
  let attachments = 0;
  const errors: string[] = [];
  const globals = {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (url: string) => {
      if (url === "/api/payments/square-config") {
        return Response.json({ config: { applicationId: "sandbox-sq0idb-fixture", locationId: "test-location" } });
      }
      assert.equal(url, "/api/payments/create-payment");
      const answer = answers[Math.min(calls, answers.length - 1)];
      calls++;
      return Response.json(answer.body, { status: answer.status });
    },
  };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  Object.assign(dom.window, { Square: squareStub });
  currentPayments = () => {
        return {
          async card() {
            return {
              async attach(element: HTMLElement) { attachments++; element.append(dom.window.document.createElement("input")); },
              async tokenize() { return { status: "OK", token: "fixture-token" }; },
              async destroy() {},
            };
          },
        };
  };
  const root = createRoot(dom.window.document.querySelector("#root")!);
  try {
    const { default: SquarePaymentForm } = await import("./SquarePaymentForm");
    const { useToast } = await import("@/hooks/use-toast");
    // Renders the toast titles the form raised, from the app's real toast store.
    const ToastProbe = () => React.createElement("output", { id: "toasts" }, useToast().toasts.map((t) => String(t.title)).join("|"));
    await act(async () => root.render(React.createElement(React.Fragment, null,
      React.createElement(SquarePaymentForm, {
        orderId: "order-fixture", amount: 10, onPaymentSuccess: () => assert.fail("a refusal is never a success"),
        onPaymentError: (message: string) => errors.push(message),
      }),
      React.createElement(ToastProbe))));
    const toasts = () => dom.window.document.querySelector("#toasts")!.textContent;
    for (let i = 0; i < 30 && attachments === 0; i++) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    }
    assert.equal(attachments, 1);
    const pay = () => dom.window.document.querySelector("button")!;
    const text = () => dom.window.document.body.textContent!;

    await act(async () => pay().click());
    assert.equal(calls, 1);
    assert.match(text(), /Marketplace payment capture cannot be verified/);
    assert.equal(pay().disabled, false, "another refusal stays retryable");
    assert.equal(pay().textContent, "Pay $10.00");
    assert.deepEqual(errors, ["Marketplace payment capture cannot be verified"]);
    assert.match(toasts()!, /Payment failed/);

    await act(async () => pay().click());
    assert.equal(calls, 2);
    assert.equal(dom.window.document.querySelector("p.text-red-800")?.textContent,
      "Checkout isn't available right now. Nothing was charged.");
    assert.doesNotMatch(text(), /Payment failed|cannot be verified/, "the old failure must not remain beside the refusal");
    assert.equal(pay().disabled, true, "Pay must not be offered after the gate's refusal");
    assert.equal(pay().textContent, "Checkout unavailable");
    assert.match(toasts()!, /Checkout isn't available/);
    assert.doesNotMatch(toasts()!, /Payment failed/, "the refusal is not toasted as a failed payment");
    assert.deepEqual(errors, ["Marketplace payment capture cannot be verified"], "the refusal is not reported as a payment error");
    await act(async () => pay().click());
    assert.equal(calls, 2, "the refused capture is never sent again");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
