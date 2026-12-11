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

test("a proof whose answer does not show the finer relation is wrong, even with the right status", async () => {
  const call = async (_m: string, _p: string, as: string) => as === "customer"
    ? { status: 200, text: "…", full: JSON.stringify({ ok: true, verifiedPaid: false }) }
    : { status: 403, text: "no" };
  const holds = { relation: "a buyer who paid", get: "/order", shows: { what: "a verified payment", test: (b: any) => b.verifiedPaid === true } };
  const wrong = await proveRelations("K", [{ as: "customer", holds }], "owner", call, emptyLedger());
  assert.equal(wrong.length, 1);
  assert.match(wrong[0], /does not show a verified payment/);
  const paid = async (m: string, p: string, as: string) => as === "customer" ? { status: 200, text: "…", full: JSON.stringify({ verifiedPaid: true }) } : call(m, p, as);
  assert.deepEqual(await proveRelations("K", [{ as: "customer", holds }], "owner", paid, emptyLedger()), []);
});

test("where both are answered 200, shows alone may tell them apart -- but only if it fails for the stranger", async () => {
  const body = (owned: boolean) => ({ status: 200, text: "…", full: JSON.stringify({ owned }) });
  const holds = { relation: "the collection's creator", get: "/ownership", shows: { what: "owned", test: (b: any) => b.owned === true } };
  const apart = async (_m: string, _p: string, as: string) => body(as === "creator");
  assert.deepEqual(await proveRelations("K", [{ as: "creator", holds }], "owner", apart, emptyLedger()), []);
  const alike = async () => body(true);
  const wrong = await proveRelations("K", [{ as: "creator", holds }], "owner", alike, emptyLedger());
  assert.equal(wrong.length, 1);
  assert.match(wrong[0], /shows them owned too/);
});

test("a stranger's answer that cannot be read proves nothing: unparseable, or a test that throws on it", async () => {
  const holds = { relation: "the collection's creator", get: "/ownership", shows: { what: "owned", test: (b: any) => b.owned === true } };
  const html = async (_m: string, _p: string, as: string) => as === "creator" ? { status: 200, text: "…", full: '{"owned":true}' } : { status: 200, text: "<html>", full: "<html>" };
  const w1 = await proveRelations("K", [{ as: "creator", holds }], "owner", html, emptyLedger());
  assert.equal(w1.length, 1);
  assert.match(w1[0], /could not be read/);
  const throwing = { ...holds, shows: { what: "owned", test: (b: any) => { if (b.who !== "creator") throw new Error("x"); return true; } } };
  const both = async (_m: string, _p: string, as: string) => ({ status: 200, text: "…", full: JSON.stringify({ who: as }) });
  const w2 = await proveRelations("K", [{ as: "creator", holds: throwing }], "owner", both, emptyLedger());
  assert.equal(w2.length, 1);
  assert.match(w2[0], /could not be read/);
});

test("two proofs with the same GET and description are each checked: a passing first one does not excuse the second", async () => {
  const body = async (_m: string, _p: string, as: string) => ({ status: 200, text: "…", full: JSON.stringify({ owned: as === "creator", otherFlag: true }) });
  const first = { relation: "r", get: "/g", shows: { what: "same words", test: (b: any) => b.owned === true } };
  const second = { relation: "r", get: "/g", shows: { what: "same words", test: (b: any) => b.otherFlag === true } };
  const wrong = await proveRelations("K", [{ as: "creator", holds: first }, { as: "creator", holds: second }], "owner", body, emptyLedger());
  assert.equal(wrong.length, 1);
  assert.match(wrong[0], /shows them same words too/);
});
