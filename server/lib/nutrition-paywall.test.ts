/**
 * The standalone Nutrition paywall must not offer a trial until the server
 * confirms eligibility for the currently authenticated account.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";

const planner = readFileSync(new URL("../../client/src/components/NutritionMealPlanner.tsx", import.meta.url), "utf8");

// Execute the exact pure decision function without importing the full planner,
// which also pulls in charts, browser widgets and all meal-planning panels.
const decision = planner.match(/^function resolveNutritionTrialState\([\s\S]*?^}/m)?.[0];
assert.ok(decision, "the planner defines a testable trial state decision");
const resolveState: (session: string, accountId?: string, lookup?: unknown) => string =
  runInNewContext(`${stripTypeScriptTypes(decision)}\nresolveNutritionTrialState;`);

test("a confirmed eligible account is the only state that can start a trial", () => {
  assert.equal(resolveState("authenticated", "buyer", { accountId: "buyer", eligible: true }), "eligible");
  assert.equal(resolveState("authenticated", "buyer", { accountId: "buyer", eligible: false }), "used");
  assert.equal(resolveState("authenticated", "buyer", { accountId: "buyer", eligible: null }), "unavailable");
  assert.equal(resolveState("authenticated", "buyer", { accountId: "buyer", eligible: "true" }), "unavailable");
  assert.equal(resolveState("authenticated", "buyer", null), "checking");
  assert.equal(resolveState("authenticated", "buyer", { accountId: "old-buyer", eligible: true }), "checking");
  assert.equal(resolveState("checking", "buyer", { accountId: "buyer", eligible: true }), "checking");
  assert.equal(resolveState("unavailable", "buyer", { accountId: "buyer", eligible: true }), "unavailable");
  assert.equal(resolveState("anonymous", "buyer", { accountId: "buyer", eligible: true }), "sign-in");
});

test("the planner uses the same eligibility gate for the CTA and the POST", () => {
  assert.match(planner, /const trialAccountId = sessionStatus === "authenticated" \? user\?\.id : undefined/);
  assert.match(planner, /const trialState = resolveNutritionTrialState\(sessionStatus, trialAccountId, trialLookup\)/);
  assert.match(planner, /const canStartNutritionTrial = trialState === "eligible" && !trialStarting/);
  assert.match(planner, /disabled=\{!canStartNutritionTrial\}\s+onClick=\{startNutritionTrial\}/);
  assert.match(planner, /if \(!trialAccountId \|\| !canStartNutritionTrial \|\| !request \|\| request\.signal\.aborted\) return;[\s\S]*?fetch\(`\/api\/users\/\$\{trialAccountId\}\/nutrition\/trial`/);
});

test("failed or superseded eligibility lookups cannot expose a trial", () => {
  const start = planner.indexOf("const readTrialEligibility");
  const end = planner.indexOf("const fetchUserData", start);
  assert.ok(start > 0 && end > start);
  const read = planner.slice(start, end);
  assert.match(read, /let eligible: boolean \| null = null/);
  assert.match(read, /if \(response.ok\)[\s\S]*?typeof data\?\.trial\?\.eligible === "boolean"/);
  assert.match(read, /if \(!request.signal.aborted\) setTrialLookup\(\{ accountId: trialAccountId, eligible \}\)/);
  assert.match(read, /return \(\) => \{\s+request\.abort\(\)/);
});

test("a trial consumed elsewhere removes the stale CTA, and account switches ignore late submits", () => {
  const start = planner.indexOf("const startNutritionTrial");
  const end = planner.indexOf("const handleAddMeal", start);
  assert.ok(start > 0 && end > start);
  const submit = planner.slice(start, end);
  assert.match(submit, /signal: request\.signal/);
  assert.match(submit, /if \(request\.signal\.aborted\) return;\s+if \(response.ok\)/);
  assert.match(submit, /response\.status === 409 && data\?\.code === "NUTRITION_TRIAL_USED"[\s\S]*?eligible: false/);
});

test("the paywall describes checked states without promoting unavailable purchases", () => {
  assert.doesNotMatch(planner, /Learn More\s*<\/Button>/);
  assert.match(planner, /Sign in to check trial availability/);
  assert.match(planner, /Checking trial availability/);
  assert.match(planner, /Trial availability unavailable/);
  assert.match(planner, /Free trial already used/);
  assert.match(planner, /Paid upgrades unavailable/);
  assert.match(planner, /Your nutrition trial has ended\. Paid Premium isn't open yet\./);
  assert.doesNotMatch(planner, /Upgrade to continue using premium features/);
});
