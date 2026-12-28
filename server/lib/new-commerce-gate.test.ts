import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { evaluateNewCommerce, isPlaceholderSetting, NEW_COMMERCE_SANDBOX_ALLOWLIST_ENV, type NewCommerceSurface } from "./new-commerce-gate";

/**
 * The new-commerce gate's decision (pure, from an environment object) and where it is called. The HTTP behaviour on every surface is in
 * routes/new-commerce-gate.postgres.test.ts and, for Catering, services/catering-square-payments.postgres.test.ts.
 */

const SURFACES: NewCommerceSurface[] = ["drinks", "marketplace", "catering"];
const MEMBER = "6f1c2a9e-1111-4c3b-9a55-0e2d7c1b9f00";
const OTHER = "0b7e4d2c-2222-4f1a-8c66-1a2b3c4d5e6f";

/** A sandbox environment with every platform credential set and well-formed, and no allowlist at all. */
const sandbox = (extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv => ({
  NODE_ENV: "production",
  SQUARE_ENV: "sandbox",
  SQUARE_ACCESS_TOKEN: "EAAAl-test-token",
  SQUARE_LOCATION_ID: "L8XYZ123",
  SQUARE_APPLICATION_ID: "sandbox-sq0idb-abc",
  ...extra,
});
const live = (extra: Record<string, string | undefined> = {}) => sandbox({ SQUARE_ENV: "production", SQUARE_LIVE_PAYMENTS_ENABLED: "true", SQUARE_APPLICATION_ID: "sq0idp-abc", ...extra });
const listed = (surface: NewCommerceSurface, value: string) => ({ [NEW_COMMERCE_SANDBOX_ALLOWLIST_ENV[surface]]: value });

test("sandbox, nothing configured: nobody may start a purchase on any surface (deny by default)", () => {
  for (const surface of SURFACES) {
    assert.deepEqual(evaluateNewCommerce(MEMBER, surface, sandbox()), { allowed: false, reason: "sandbox_caller_not_listed" }, surface);
    assert.deepEqual(evaluateNewCommerce(MEMBER, surface, sandbox(listed(surface, ""))), { allowed: false, reason: "sandbox_caller_not_listed" }, surface);
    assert.deepEqual(evaluateNewCommerce(MEMBER, surface, sandbox(listed(surface, "   "))), { allowed: false, reason: "sandbox_caller_not_listed" }, surface);
  }
});

test("sandbox: a listed member may, on that surface only; an unlisted one may not", () => {
  for (const surface of SURFACES) {
    const env = sandbox(listed(surface, `${OTHER}, ${MEMBER}`));
    assert.deepEqual(evaluateNewCommerce(MEMBER, surface, env), { allowed: true, environment: "sandbox" }, surface);
    assert.equal(evaluateNewCommerce("ffffffff-3333-4444-5555-666666666666", surface, env).allowed, false, surface);
    for (const elsewhere of SURFACES.filter((s) => s !== surface)) {
      assert.equal(evaluateNewCommerce(MEMBER, elsewhere, env).allowed, false, `${surface}'s list grants nothing on ${elsewhere}`);
    }
  }
});

test("sandbox: a malformed allowlist allows nobody, never everybody (whitespace around an entry is trimmed, as an operator would expect)", () => {
  assert.equal(evaluateNewCommerce(MEMBER, "drinks", sandbox(listed("drinks", ` ${OTHER} ,\t${MEMBER}\n`))).allowed, true);
  for (const value of ["*", `${MEMBER},*`, `${MEMBER},`, `,${MEMBER}`, `${MEMBER},,${OTHER}`, `${MEMBER} ${OTHER}`, `${MEMBER};${OTHER}`, `'${MEMBER}'`, `${MEMBER}\u200b`, "x".repeat(201)]) {
    assert.deepEqual(evaluateNewCommerce(MEMBER, "drinks", sandbox(listed("drinks", value))), { allowed: false, reason: "sandbox_allowlist_invalid" }, JSON.stringify(value));
  }
});

test("sandbox: only an exact, well-formed caller id matches", () => {
  const env = sandbox(listed("marketplace", MEMBER));
  for (const caller of [undefined, null, "", ` ${MEMBER}`, `${MEMBER} `, MEMBER.toUpperCase(), { id: MEMBER }, [MEMBER], `${MEMBER},${OTHER}`]) {
    assert.equal(evaluateNewCommerce(caller, "marketplace", env).allowed, false, JSON.stringify(caller));
  }
});

test("the wedding sandbox tester id grants nothing on these surfaces", () => {
  for (const surface of SURFACES) {
    const env = sandbox({ WEDDING_SQUARE_SANDBOX_TEST_USER_ID: MEMBER, SQUARE_LIVE_PAYMENTS_ENABLED: "false" });
    assert.equal(evaluateNewCommerce(MEMBER, surface, env).allowed, false, surface);
  }
});

test("live keeps today's policy: every member may buy, and nothing here can make Square live", () => {
  for (const surface of SURFACES) assert.deepEqual(evaluateNewCommerce(MEMBER, surface, live()), { allowed: true, environment: "production" }, surface);
  // SQUARE_ENV=production without Myron's second switch, or outside a production runtime, is not live: it is unsafe, and refused.
  for (const env of [live({ SQUARE_LIVE_PAYMENTS_ENABLED: undefined }), live({ SQUARE_LIVE_PAYMENTS_ENABLED: "yes" }), live({ NODE_ENV: "development" })]) {
    for (const surface of SURFACES) assert.deepEqual(evaluateNewCommerce(MEMBER, surface, env), { allowed: false, reason: "environment_unsafe" }, surface);
  }
});

test("an unset, mistyped or unsafe environment refuses even a listed member", () => {
  for (const SQUARE_ENV of [undefined, "", "Sandbox ", "sandbx", "live"]) {
    const env = sandbox({ SQUARE_ENV, ...listed("drinks", MEMBER) });
    const decision = evaluateNewCommerce(MEMBER, "drinks", env);
    // "Sandbox " trims and folds to sandbox under the shared policy, which is that policy's rule, not this gate's; it still needs the list.
    if (SQUARE_ENV === "Sandbox ") assert.deepEqual(decision, { allowed: true, environment: "sandbox" });
    else assert.deepEqual(decision, { allowed: false, reason: "environment_unsafe" }, String(SQUARE_ENV));
  }
});

test("a missing or placeholder platform credential refuses even a listed member, in sandbox and live", () => {
  const required: Record<NewCommerceSurface, string[]> = {
    drinks: ["SQUARE_ACCESS_TOKEN", "SQUARE_LOCATION_ID"],
    marketplace: ["SQUARE_ACCESS_TOKEN", "SQUARE_LOCATION_ID", "SQUARE_APPLICATION_ID"],
    catering: [],
  };
  for (const surface of SURFACES) {
    for (const make of [sandbox, live]) {
      for (const name of required[surface]) {
        for (const [value, reason] of [[undefined, "credential_missing"], ["", "credential_missing"], ["  ", "credential_missing"], ["SANDBOX_APP_ID", "credential_placeholder"], ["SANDBOX_LOCATION_ID", "credential_placeholder"], ["your_access_token_here", "credential_placeholder"], ["<location id>", "credential_placeholder"], ["${SQUARE_LOCATION_ID}", "credential_placeholder"], ["changeme", "credential_placeholder"]] as const) {
          const env = make({ [name]: value, ...listed(surface, MEMBER) });
          assert.deepEqual(evaluateNewCommerce(MEMBER, surface, env), { allowed: false, reason }, `${surface} ${name}=${JSON.stringify(value)}`);
        }
      }
    }
  }
  // Catering pays into the provider's own connected account, so it needs no platform token; its own readiness check runs after the gate.
  assert.equal(evaluateNewCommerce(MEMBER, "catering", sandbox({ SQUARE_ACCESS_TOKEN: undefined, SQUARE_LOCATION_ID: undefined, ...listed("catering", MEMBER) })).allowed, true);
  for (const real of ["EAAAl-test-token", "L8XYZ123", "sandbox-sq0idb-abc", "sq0idp-abc"]) assert.equal(isPlaceholderSetting(real), false, real);
});

/* ------------------------------------------------------------------------------------------------------------------------------- *
 * Call sites. Each new purchase is gated BEFORE its first new row, reservation or provider call, and replay/recovery is not gated.
 * ------------------------------------------------------------------------------------------------------------------------------- */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
/** The text of the route or function that starts at `start`, up to the next top-level route/function. */
function section(source: string, start: string): string {
  const at = source.indexOf(start);
  assert.ok(at >= 0, `missing: ${start}`);
  const next = source.slice(at + start.length).search(/\n(r|router)\.(get|post|put|patch|delete)\(|\n  async function |\nexport /);
  return next < 0 ? source.slice(at) : source.slice(at, at + start.length + next);
}
function before(body: string, gate: string, later: string, label: string) {
  const g = body.indexOf(gate);
  const l = body.indexOf(later);
  assert.ok(g >= 0, `${label}: the gate is called`);
  assert.ok(l >= 0, `${label}: ${later} is still there to order against`);
  assert.ok(g < l, `${label}: the gate comes before ${later}`);
  assert.equal(body.split(gate).length - 1, 1, `${label}: called exactly once`);
}

test("drinks: all three create-checkout routes call the gate before their session insert and Square payment link", () => {
  const drinks = read("../routes/drinks.ts");
  for (const [route, table] of [
    ['r.post("/collections/:id/create-checkout"', ".insert(drinkCollectionCheckoutSessions)"],
    ['r.post("/bundles/:id/create-checkout"', ".insert(drinkBundleCheckoutSessions)"],
    ['r.post("/creators/:userId/membership/create-checkout"', ".insert(creatorMembershipCheckoutSessions)"],
  ] as const) {
    const body = section(drinks, route);
    before(body, 'newCommerceAllowed(req.user!.id, "drinks")', table, route);
    before(body, 'newCommerceAllowed(req.user!.id, "drinks")', "paymentLinks.create(", route);
  }
  // Every Square payment link and checkout-session insert in drinks is one of those three.
  assert.equal((drinks.match(/paymentLinks\.create\(/g) ?? []).length, 3);
  assert.equal((drinks.match(/newCommerceAllowed\(/g) ?? []).length, 3);
});

test("Marketplace: orders/checkout gates after its idempotent replay and before the product read and insert", () => {
  const body = section(read("../routes/orders.ts"), 'router.post("/checkout"');
  before(body, 'newCommerceAllowed(buyerId, "marketplace")', ".from(products)", "orders/checkout");
  before(body, 'newCommerceAllowed(buyerId, "marketplace")', "tx.insert(orders)", "orders/checkout");
  assert.ok(body.indexOf('message: "Order already created"') < body.indexOf('newCommerceAllowed(buyerId, "marketplace")'), "the replay of an existing order answers first");
});

test("Marketplace: create-payment gates only a fresh capture, before the reservation and the Square client", () => {
  const body = section(read("../routes/payments.ts"), 'router.post("/create-payment"');
  const gate = 'order.paymentStatus === "unverified" && !newCommerceAllowed(buyerId, "marketplace")';
  before(body, gate, "reserveMarketplaceCapture(", "create-payment");
  before(body, gate, "getSquareClient()", "create-payment");
});

test("Catering: createPayment gates after the customer and invoice checks, before the credential read, retirement and attempt insert", () => {
  const body = section(read("../services/catering-square-payments.ts"), "  async function createPayment(");
  const gate = 'newCommerceAllowed(input.userId, "catering")';
  before(body, "if (!invoiceOnBooking) return", gate, "ownership first, so a stranger still gets not_found");
  for (const later of ["connections.getReadyConnectedCredentials(", "retireExpiredCheckouts(", "tx.insert(cateringBookingPaymentAttempts)", "completeCreation("]) before(body, gate, later, `catering ${later}`);
});
