/**
 * The relation check the three cross-member sweeps run (relation-proof.ts), held against a fake app, so the check itself cannot quietly stop
 * checking: each test below is one way a relation attempt could pass while proving nothing.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { emptyLedger, proveRelations } from "./relation-proof";

/** A fake app: GET /booking answers 200 to the customer and `strangerStatus` to everyone else. */
const app = (strangerStatus = 404) => async (_m: string, path: string, as: string) =>
  ({ status: path === "/booking" && as === "customer" ? 200 : strangerStatus, text: `${as} ${path}` });

test("an attempt by someone other than the stranger with no holds is wrong", async () => {
  const wrong = await proveRelations("K", [{ as: "customer" }], "owner", app(), emptyLedger());
  assert.equal(wrong.length, 1);
  assert.match(wrong[0], /declares no relation/);
});

test("the stranger may not declare a relation", async () => {
  const wrong = await proveRelations("K", [{ as: "other", holds: "none" }], "owner", app(), emptyLedger());
  assert.equal(wrong.length, 1);
});

test("a proof the identity does not pass is wrong: the fixture does not give the relation", async () => {
  const wrong = await proveRelations("K", [{ as: "creator", holds: { relation: "the booking's customer", get: "/booking" } }], "owner", app(), emptyLedger());
  assert.equal(wrong.length, 1);
  assert.match(wrong[0], /does not give the relation/);
});

test("a proof the stranger passes too is wrong: it cannot tell the relation from none", async () => {
  const wrong = await proveRelations("K", [{ as: "customer", holds: { relation: "the booking's customer", get: "/booking" } }], "owner", app(200), emptyLedger());
  assert.equal(wrong.length, 1);
  assert.match(wrong[0], /cannot tell/);
});

test("a proof that tells the relation from none passes and is counted; none and unproved are counted apart", async () => {
  const ledger = emptyLedger();
  const wrong = await proveRelations("K", [
    { as: "customer", holds: { relation: "the booking's customer", get: "/booking" } },
    { as: "customer", holds: { relation: "the booking's customer", get: "/booking" } },
    { as: "creator", holds: "none" },
    { as: "owner", holds: { relation: "x", unproved: "no GET shows it" } },
    { as: "other" },
  ], "staff", app(), ledger);
  assert.deepEqual(wrong, []);
  assert.equal(ledger.proved, 2);
  assert.equal(ledger.none, 1);
  assert.equal(ledger.unproved.length, 1);
});

test("an unproved relation must say what and why", async () => {
  const wrong = await proveRelations("K", [{ as: "customer", holds: { relation: "buyer", unproved: " " } }], "owner", app(), emptyLedger());
  assert.equal(wrong.length, 1);
});
