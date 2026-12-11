import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import express from "express";
import type { AddressInfo } from "node:net";
import {
  createWeddingSquareWebhookIntake,
  createWeddingSquareWebhookRouter,
  WeddingSquareWebhookIntakeError,
  type WeddingSquareWebhookSink,
} from "./wedding-square-webhook";

const url = "https://chefsire.com/api/wedding/subscription/webhooks/square";
const key = "wedding-signature-test-key-0123456789-abcdef";
const validEvent = {
  event_id: "event-1",
  type: "subscription.updated",
  merchant_id: "wedding-merchant",
  data: { type: "subscription", id: "subscription-1", object: { subscription: { status: "ACTIVE", customer_id: "UNTRUSTED" } } },
};
function sign(body: string, destination = url, secret = key) {
  return createHmac("sha256", secret).update(destination + body).digest("base64");
}
async function env<T>(run: () => Promise<T>): Promise<T> {
  const settings = {
    SQUARE_ENV: "sandbox",
    WEDDING_SQUARE_SANDBOX_ENROLLMENT_ENABLED: "true",
    WEDDING_SQUARE_SANDBOX_WEBHOOK_ENABLED: "true",
    WEDDING_SQUARE_SANDBOX_MERCHANT_ID: "wedding-merchant",
    WEDDING_SQUARE_WEBHOOK_NOTIFICATION_URL: url,
    WEDDING_SQUARE_WEBHOOK_SIGNATURE_KEY: key,
  };
  const before = Object.fromEntries(Object.keys(settings).map((k) => [k, process.env[k]]));
  Object.assign(process.env, settings);
  try { return await run(); }
  finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}
async function appTest(
  sink: WeddingSquareWebhookSink,
  run: (send: (body: string, signature?: string) => Promise<Response>) => Promise<void>,
) {
  const app = express();
  app.use(express.json({
    verify: (req, _res, bytes) => {
      (req as express.Request & { rawBody?: string }).rawBody = bytes.toString("utf8");
    },
  }));
  app.use("/api/wedding", createWeddingSquareWebhookRouter(sink));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  try {
    const port = (server.address() as AddressInfo).port;
    await run((body, signature = sign(body)) => fetch(
      `http://127.0.0.1:${port}/api/wedding/subscription/webhooks/square`, {
        method: "POST", headers: {
          "Content-Type": "application/json",
          "x-square-hmacsha256-signature": signature,
        },
        body,
      },
    ));
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()));
  }
}

test("real Square HMAC over raw body and configured HTTPS URL queues event, not entitlement", () =>
  env(async () => {
    const recorded: unknown[] = [];
    await appTest({ record: async (entry) => { recorded.push(entry); return "recorded"; } }, async (send) => {
      const response = await send(JSON.stringify(validEvent));
      assert.equal(response.status, 202);
      assert.deepEqual(await response.json(), { ok: true, queued: true });
      assert.equal(response.headers.get("cache-control"), "no-store");
    });
    assert.deepEqual(recorded, [{
      eventId: "event-1", eventType: "subscription.updated", merchantId: "wedding-merchant",
      objectId: "subscription-1",
    }]);
    assert.equal("data" in (recorded[0] as object), false);
  }));

test("tampered body, signature key and configured notification URL reject without DB writes", () =>
  env(async () => {
    let calls = 0;
    await appTest({ record: async () => { calls++; return "recorded"; } }, async (send) => {
      const original = JSON.stringify(validEvent);
      const forged = JSON.stringify({ ...validEvent, event_id: "event-tampered" });
      assert.equal((await send(forged, sign(original))).status, 401);
      assert.equal((await send(original, sign(original, url, "different-secret"))).status, 401);
      assert.equal((await send(original, sign(original, "https://other.test/api/wedding/subscription/webhooks/square"))).status, 401);
      assert.equal((await send(original, "invalid-base64")).status, 401);
    });
    assert.equal(calls, 0);
  }));

test("cross-merchant payload is refused after signature validation", () =>
  env(async () => {
    let calls = 0;
    await appTest({ record: async () => { calls++; return "recorded"; } }, async (send) => {
      const body = JSON.stringify({ ...validEvent, merchant_id: "foreign-merchant" });
      assert.equal((await send(body)).status, 400);
      assert.equal((await send(JSON.stringify({ ...validEvent, event_id: "" }))).status, 400);
    });
    assert.equal(calls, 0);
  }));

test("signed unrelated event types are ignored, not enqueued as paid evidence", () =>
  env(async () => {
    let calls = 0;
    await appTest({ record: async () => { calls++; return "recorded"; } }, async (send) => {
      assert.equal((await send(JSON.stringify({ ...validEvent, type: "customer.updated" }))).status, 204);
    });
    assert.equal(calls, 0);
  }));

test("signed dispute creation and state changes persist only the dispute ID hint", () => env(async () => {
  const recorded: unknown[] = [];
  await appTest({ record: async event => { recorded.push(event); return "recorded"; } }, async send => {
    for (const type of ["dispute.created", "dispute.state.updated"]) {
      assert.equal((await send(JSON.stringify({ ...validEvent, type,
        data: { type: "dispute", id: "dispute-1", object: { dispute: { disputed_payment: { payment_id: "UNTRUSTED" } } } },
      }))).status, 202);
    }
    assert.equal((await send(JSON.stringify({ ...validEvent, type: "dispute.evidence.created" }))).status, 204);
  });
  assert.equal(recorded.length, 2);
  assert.ok(recorded.every(event => (event as any).objectId === "dispute-1" && !("data" in (event as any))));
}));

test("live billing switch disables webhook intake before any persistence", () => env(async () => {
  const before = process.env.SQUARE_LIVE_PAYMENTS_ENABLED;
  process.env.SQUARE_LIVE_PAYMENTS_ENABLED = "true";
  try { await appTest({ record: async () => { throw Error("must not persist"); } }, async send => {
    assert.equal((await send(JSON.stringify(validEvent))).status, 503);
  }); } finally {
    if (before === undefined) delete process.env.SQUARE_LIVE_PAYMENTS_ENABLED;
    else process.env.SQUARE_LIVE_PAYMENTS_ENABLED = before;
  }
}));

test("durable insert and unique duplicate acknowledgment use only event metadata", () =>
  env(async () => {
    const statements: { sql: string; params: (string | null)[] }[] = [];
    let seen = false;
    const service = createWeddingSquareWebhookIntake({
      query: async (sql, params) => {
        statements.push({ sql, params });
        if (seen) return { rowCount: 0 };
        seen = true;
        return { rowCount: 1 };
      },
    });
    const event = { eventId: "event-1", eventType: "invoice.payment_made", merchantId: "wedding-merchant" };
    assert.equal(await service.record(event), "recorded");
    assert.equal(await service.record(event), "duplicate");
    assert.equal(statements.length, 2);
    for (const entry of statements) {
      assert.match(entry.sql, /ON CONFLICT \(square_environment, square_merchant_id, event_id\) DO NOTHING/);
      assert.deepEqual(entry.params, ["event-1", "wedding-merchant", "invoice.payment_made", null]);
      assert.doesNotMatch(entry.sql, /verified_paid_through|subscription_history/);
    }
  }));

test("payment and refund deliveries retain only canonical object lookup hints", () =>
  env(async () => {
    const recorded: unknown[] = [];
    await appTest({ record: async (entry) => { recorded.push(entry); return "recorded"; } }, async (send) => {
      for (const family of ["payment", "refund"]) {
        const body = { ...validEvent, type: `${family}.updated`, data: {
          type: family, id: `${family}-1`, object: { [family]: {
            status: "COMPLETED", customer_id: "private-customer", card: { last_4: "1234" },
          } },
        } };
        assert.equal((await send(JSON.stringify(body))).status, 202);
      }
    });
    assert.deepEqual(recorded, ["payment", "refund"].map((family) => ({
      eventId: "event-1", eventType: `${family}.updated`, merchantId: "wedding-merchant", objectId: `${family}-1`,
    })));
  }));

test("malformed or cross-family correlation metadata cannot reach the sink", () =>
  env(async () => {
    let calls = 0;
    await appTest({ record: async () => { calls++; return "recorded"; } }, async (send) => {
      for (const data of [null, {}, {type:"payment", id:"different-family"},
        {type:"subscription", id:" padded"}, {type:"subscription", id:"a".repeat(201)},
        {type:"subscription", id:123}, {type:"subscription", id:"bad\nvalue"}]) {
        assert.equal((await send(JSON.stringify({...validEvent, data}))).status, 400);
      }
    });
    assert.equal(calls, 0);
    const sink = createWeddingSquareWebhookIntake({query: async () => { calls++; return {rowCount:1}; }});
    await assert.rejects(sink.record({eventId:"event-1",eventType:"payment.updated",
      merchantId:"wedding-merchant",objectId:" padded"}), WeddingSquareWebhookIntakeError);
    assert.equal(calls, 0);
  }));

test("legacy notification without data remains durably pending with no inferred object ID", () =>
  env(async () => {
    const recorded: unknown[] = [];
    await appTest({ record: async (entry) => { recorded.push(entry); return "recorded"; } }, async (send) => {
      assert.equal((await send(JSON.stringify({event_id:"legacy-event",type:"payment.updated",
        merchant_id:"wedding-merchant"}))).status, 202);
    });
    assert.deepEqual(recorded,[{eventId:"legacy-event",eventType:"payment.updated",
      merchantId:"wedding-merchant",objectId:null}]);
  }));

test("failed or ambiguous Neon persistence causes 503, never 2xx acknowledgment", () =>
  env(async () => {
    for (const state of ["throw", "unknown"] as const) {
      const sink = createWeddingSquareWebhookIntake({
        query: async () => {
          if (state === "throw") throw new Error("private DB credentials");
          return { rowCount: null };
        },
      });
      await assert.rejects(sink.record({
        eventId: "event-1", eventType: "subscription.updated", merchantId: "wedding-merchant",
      }), (error: unknown) => {
        assert.ok(error instanceof WeddingSquareWebhookIntakeError);
        assert.doesNotMatch(error.message, /credentials|event-1/);
        return true;
      });
      await appTest(sink, async (send) => {
        const response = await send(JSON.stringify(validEvent));
        assert.equal(response.status, 503);
        assert.equal(response.headers.get("retry-after"), "5");
      });
    }
  }));

test("sandbox-only feature defaults OFF, including with valid signed requests", () =>
  env(async () => {
    for (const [name, value] of [
      ["WEDDING_SQUARE_SANDBOX_WEBHOOK_ENABLED", "false"],
      ["SQUARE_ENV", "production"],
      ["WEDDING_SQUARE_SANDBOX_ENROLLMENT_ENABLED", "false"],
      ["WEDDING_SQUARE_WEBHOOK_NOTIFICATION_URL", "http://chefsire.com/api/wedding/subscription/webhooks/square"],
      ["WEDDING_SQUARE_WEBHOOK_NOTIFICATION_URL", "https://other.test/incorrect"],
      ["WEDDING_SQUARE_WEBHOOK_SIGNATURE_KEY", ""],
      ["WEDDING_SQUARE_SANDBOX_MERCHANT_ID", ""],
    ] as const) {
      const previous = process.env[name]; process.env[name] = value;
      try {
        let calls = 0;
        await appTest({ record: async () => { calls++; return "recorded"; } }, async (send) => {
          assert.equal((await send(JSON.stringify(validEvent))).status, 503);
        });
        assert.equal(calls, 0);
      } finally {
        if (previous === undefined) delete process.env[name]; else process.env[name] = previous;
      }
    }
  }));

/*
 * A WIRE-SHAPED REFUND, WHICH IS NOT THE SAME TEST AS THE ONE ABOVE.
 *
 * The record's 20:2x list named this: "catering-square-payments.ts reads payment.order_id and
 * order_updated.order_id (snake_case, correct), and the wedding-square-* libraries use wire names. That was a
 * grep, not a test; a wire-shaped refund through each would settle it."
 *
 * The existing refund case here sends `object: { refund: { status, customer_id, card } }` -- a shape invented
 * by the test, carrying no identifiers at all. A real Square refund object carries THREE plausible ids as
 * siblings: its own `id`, the `payment_id` it refunds, and the `order_id` that payment settled. The route
 * must correlate on `data.id`, and `data.id` is the refund's. Picking either sibling would attach the event to
 * a different provider record, and because the route stores only the id, nothing downstream could tell.
 *
 * That is the whole reason to send the real shape rather than a reduced one: a payload with a single id cannot
 * distinguish a correct reader from one that happens to find the only value present.
 */
const wireRefund = (type: "refund.created" | "refund.updated") => ({
  merchant_id: "wedding-merchant",
  type,
  event_id: `event-${type}`,
  created_at: "2026-12-11T21:00:00Z",
  data: {
    type: "refund",
    id: "RF_3bXyZ9refund",
    object: {
      refund: {
        id: "RF_3bXyZ9refund",
        status: "COMPLETED",
        amount_money: { amount: 2500, currency: "USD" },
        payment_id: "PY_7kLmN2payment",
        order_id: "OR_9pQrS4order",
        location_id: "L_WEDDING",
        created_at: "2026-12-11T20:59:00Z",
        updated_at: "2026-12-11T21:00:00Z",
      },
    },
  },
});

test("a wire-shaped refund correlates on the refund id, not the payment or order id beside it", () =>
  env(async () => {
    const recorded: unknown[] = [];
    await appTest({ record: async (entry) => { recorded.push(entry); return "recorded"; } }, async (send) => {
      for (const type of ["refund.created", "refund.updated"] as const) {
        const response = await send(JSON.stringify(wireRefund(type)));
        assert.equal(response.status, 202, `${type} must be queued`);
        assert.deepEqual(await response.json(), { ok: true, queued: true });
      }
    });
    assert.deepEqual(recorded, (["refund.created", "refund.updated"] as const).map((type) => ({
      eventId: `event-${type}`, eventType: type, merchantId: "wedding-merchant",
      objectId: "RF_3bXyZ9refund",
    })));
    // Stated as its own assertion rather than left implicit in the deepEqual, because THIS is the defect the
    // case exists to catch: either sibling id would be a plausible-looking value and a wrong correlation.
    for (const entry of recorded as { objectId: string }[]) {
      assert.notEqual(entry.objectId, "PY_7kLmN2payment", "the payment id is not the refund's identity");
      assert.notEqual(entry.objectId, "OR_9pQrS4order", "nor is the order id");
    }
  }));

test("a wire-shaped refund's money, card-adjacent and location fields never reach the sink", () =>
  env(async () => {
    const recorded: Record<string, unknown>[] = [];
    await appTest({ record: async (entry) => { recorded.push(entry as Record<string, unknown>); return "recorded"; } },
      async (send) => { assert.equal((await send(JSON.stringify(wireRefund("refund.created")))).status, 202); });
    assert.deepEqual(Object.keys(recorded[0]).sort(), ["eventId", "eventType", "merchantId", "objectId"]);
    const serialized = JSON.stringify(recorded[0]);
    for (const leaked of ["amount_money", "2500", "L_WEDDING", "PY_7kLmN2payment", "OR_9pQrS4order"]) {
      assert.equal(serialized.includes(leaked), false, `${leaked} must not reach the sink`);
    }
  }));

test("a refund event whose data.type claims another family is refused, not stored under the wrong identity", () =>
  env(async () => {
    // The cross-family check already has a case, but not for a refund carrying a payment id as its data.id --
    // the shape where a wrong reading would look entirely reasonable, since that id really is in the payload.
    let calls = 0;
    await appTest({ record: async () => { calls++; return "recorded"; } }, async (send) => {
      const event = wireRefund("refund.created");
      const body = { ...event, data: { ...event.data, type: "payment", id: "PY_7kLmN2payment" } };
      assert.equal((await send(JSON.stringify(body))).status, 400);
    });
    assert.equal(calls, 0, "a mismatched family must never be recorded, however plausible its id");
  }));
