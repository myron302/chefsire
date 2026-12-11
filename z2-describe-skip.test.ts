import test, { describe, it } from "node:test";
import assert from "node:assert/strict";
const PG = process.env.MISSING_URL;
describe("the database half", { skip: !PG }, () => {
  it("asserts the protection", () => { assert.fail("never runs without MISSING_URL"); });
});
test("an unrelated passing test in the same file", () => { assert.ok(true); });
