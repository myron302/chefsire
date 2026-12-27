/**
 * The parameterless creates, called with VALID bodies, have their successful answers scanned for secrets.
 *
 * Why this exists. #1915 gave every scratch member row a canary password hash and phone (test-support/secret-canary.ts) and scanned
 * every write answer in `write-path-sweep` (C1) and the three cross-member sweeps (X5). But C1 sends an empty body, so a create is
 * refused before it builds anything, and X5 only calls writes aimed at another member's parent. So the SUCCESSFUL answer of a
 * parameterless create (`POST /api/posts`, `/api/remixes`, `/api/clubs` ...) was never seen by any canary: one of them answering the
 * caller's whole `users` row, or the joined author of the thing it touched, passed every suite (found by a fresh agent's mutation on
 * #1915, `…KhTCYL`'s Next item 1).
 *
 * This proves, for each create in CREATES, called by its own fresh member with a body that succeeds:
 *   K1 the call succeeds (2xx), the row it writes for that caller is in the database afterwards, and its answer names what it made
 *      or touched, so neither a refusal nor a 2xx that wrote nothing can pass the scan (Codex and Greptile, #1928);
 *   K2 the answer carries no password hash (anyone's, the caller's own included), no member phone but the caller's, and no email but
 *      the caller's, to the member who made it;
 *   K5 (since 2026-12-27) every POST in NO_ROW, which writes no row, succeeds with its body and answers what it was asked; K2 scans it;
 *   K3 the ledger is exact: every parameterless POST the live router serves is either in CREATES or in NOT_YET, and NOT_YET holds no
 *      route that is gone, so the list can only shrink.
 *
 * The other members the creates touch (the author of the post liked, the member followed or messaged, the recipe's owner) are public
 * accounts with complete rows, so a joined row of theirs carries their canary too.
 *
 * Measured 2026-12-26 (`…KhTDPs`) on `main` at 67fb0a94: 144 parameterless POST paths; this calls 13 social and recipe ones. Since
 * 2026-12-26 (`…KhTCAB`) it also calls `POST /api/competitions`, on the competition tables in their declared shape, which GPT's read-only
 * catalogue read (04:37 UTC) found production has (test-support/competition-tables.ts). Before, the clone held 0002's older table and the
 * create answered 409, so it was listed as BLOCKED and its answer was never scanned. And the seven pantry household creates (PANTRY below),
 * each prepared through the real routes so that another member is in the household whose answer lists its members. And, since
 * 2026-12-26 (`…KhTBuY`), the two analytics writes. And (`…KhTD1h`) three allergies creates and the five adaptive-planner ones; the fourth,
 * `product-allergens`, is PAUSED below and K4 proves its refusal.
 * And (2026-12-27, `…KhTBPn`) ten more meal-planner writes: settings, week entry and share metadata, events, the three campaign writes,
 * the two pantry-to-grocery writes, the recommendation generator, the week generator (on the caller's own trial) and assistant-apply. Adding `from-pantry` is how its cross-member read was found (#1973), and `campaigns/active` how a
 * repeated campaign got stuck (#1974); neither shows here, because each caller is fresh and alone.
 * And (2026-12-27, `…KhTAdu`) eight wedding planner writes (WEDDING below), the quote request among them; K6 holds where its mail went.
 * And three drinks member creates (DRINKS below): a custom drink, a submitted recipe and a free public collection.
 *
 * Real HTTP, the real app, real SQL on a production-shaped scratch database (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { testAuthHeader } from "../test-support/auth-test-env";
// Imported before the app: it records mount paths as routers register.
import { enumerateMethod, type Layer } from "../test-support/live-route-walk";

const PG_URL = process.env.CS_TEST_PG_URL;
// No create here may reach OpenAI: a developer's or runner's key would make this suite spend money and depend on a network answer
// (Codex and Greptile on #1982). Every OpenAI caller reads the key when it is called, so clearing it before the app is imported (below)
// puts them all on their built-in fallbacks. K5 checks that the AI routes still answered, from that fallback.
delete process.env.OPENAI_API_KEY;

type Fixture = { other: string; otherPost: string; otherComment: string; otherRecipe: string; caller: string; callerPost: string };
/** A call made through the real routes while preparing a create's state; it must succeed, or preparing failed. */
type Call = (as: string, path: string, body?: Record<string, unknown>) => Promise<any>;
type Create = {
  /**
   * Counts the rows this create wrote for its caller ($1 caller, $2 other, $3 other's post, $4 other's comment, $5 other's recipe,
   * $6 caller's post, $7 the id `names` read from the answer, $8 what `prepare` returned, or '').
   */
  persisted: string;
  /** State the create needs first (a household to join, an item to sync), made through the real routes; returns one id or code. */
  prepare?: (f: Fixture, call: Call, fixture: (text: string, params?: unknown[]) => Promise<unknown>) => Promise<string>;
  body: (f: Fixture, x: string) => Record<string, unknown>; names: (f: Fixture, json: any, x: string) => string };

/**
 * The pantry household (2026-12-26, `…KhTCAB`). Its answers list the household's members, a join of `users`, which is where #1907 found
 * one member's email handed to another. Each one that answers members is prepared so that ANOTHER member is in the household, so a
 * member serializer that let `users` columns through would put that member's canary hash, phone and email in the answer.
 */
const householdOf = async (owner: string, call: Call, name: string) =>
  (await call(owner, "/api/pantry/household", { name })).household as { id: string; inviteCode: string };
const PANTRY: Record<string, Create> = {
  "/api/pantry/items": { persisted: "SELECT count(*) FROM pantry_items WHERE id = $7 AND user_id = $1 AND name = 'Canary flour'",
    body: () => ({ name: "Canary flour", quantity: 2, unit: "cup" }), names: (_f, j) => String(j?.id ?? "") },
  "/api/pantry/household": { persisted: "SELECT count(*) FROM pantry_household_members m JOIN pantry_households h ON h.id = m.household_id WHERE m.user_id = $1 AND m.role = 'owner' AND h.owner_id = $1 AND h.id = $7 AND h.name = 'Canary home'",
    body: () => ({ name: "Canary home" }), names: (_f, j) => String(j?.household?.id ?? "") },
  // The other member owns the household; the caller's answer lists them.
  "/api/pantry/household/join": { persisted: "SELECT count(*) FROM pantry_household_members m JOIN pantry_households h ON h.id = m.household_id WHERE m.user_id = $1 AND m.role = 'member' AND h.owner_id = $2 AND h.id = split_part($8, ' ', 1)",
    prepare: async (f, call) => { const h = await householdOf(f.other, call, "Other's home"); return `${h.id} ${h.inviteCode}`; },
    // The answer must list the other member: the join is only a leak test if someone else's row is in it.
    body: (_f, x) => ({ inviteCode: x.split(" ")[1] }), names: (f, j, x) => (j?.members?.some((m: any) => m.userId === f.other) ? x.split(" ")[0] : "") },
  "/api/pantry/household/invite": { persisted: "SELECT count(*) FROM pantry_household_invites WHERE invited_by_user_id = $1 AND invited_user_id = $2 AND household_id = $8 AND status = 'pending'",
    prepare: async (f, call) => (await householdOf(f.caller, call, "Caller's home")).id,
    body: (f) => ({ emailOrUserId: f.other }), names: (f) => f.other },
  // A leave writes an absence: the other's household is still there, and the caller is no longer in it.
  "/api/pantry/household/leave": { persisted: "SELECT count(*) FROM pantry_households h WHERE h.id = $8 AND h.owner_id = $2 AND NOT EXISTS (SELECT 1 FROM pantry_household_members m WHERE m.household_id = h.id AND m.user_id = $1)",
    prepare: async (f, call) => {
      const h = await householdOf(f.other, call, "Other's home");
      await call(f.caller, "/api/pantry/household/join", { inviteCode: h.inviteCode });
      return h.id;
    },
    body: () => ({}), names: () => '"ok":true' },
  // Into the prepared household, not merely some household (Greptile on #1939).
  "/api/pantry/household/sync": { persisted: "SELECT count(*) FROM pantry_items WHERE id = split_part($8, ' ', 1) AND user_id = $1 AND household_id = split_part($8, ' ', 2)",
    prepare: async (f, call) => {
      const h = await householdOf(f.other, call, "Other's home");
      await call(f.caller, "/api/pantry/household/join", { inviteCode: h.inviteCode });
      return `${(await call(f.caller, "/api/pantry/items", { name: "Canary oats" })).id} ${h.id}`;
    },
    body: () => ({}), names: () => '"moved":1' },
  // The other member's "Canary rice" is already in the household; the caller's own one is the incoming duplicate, kept as well.
  "/api/pantry/household/resolve-duplicates": { persisted: "SELECT count(*) FROM pantry_items WHERE id = split_part($8, ' ', 1) AND user_id = $1 AND household_id = split_part($8, ' ', 3)",
    prepare: async (f, call) => {
      const h = await householdOf(f.other, call, "Other's home");
      await call(f.other, "/api/pantry/items", { name: "Canary rice" });
      await call(f.other, "/api/pantry/household/sync");
      await call(f.caller, "/api/pantry/household/join", { inviteCode: h.inviteCode });
      const mine = String((await call(f.caller, "/api/pantry/items", { name: "Canary rice" })).id);
      const theirs = (await call(f.caller, "/api/pantry/household/sync")).duplicates?.[0];
      const existingId = String(theirs?.existingId ?? theirs?.existing?.id ?? "");
      assert.ok(existingId, `the caller's sync reported no duplicate: ${JSON.stringify(theirs)}`);
      return `${mine} ${existingId} ${h.id}`;
    },
    body: (_f, x) => ({ decisions: [{ incomingId: x.split(" ")[0], existingId: x.split(" ")[1], action: "keepBoth" }] }),
    names: () => '"kept":1' },
};

/**
 * Allergies and the adaptive planner (2026-12-26, `…KhTD1h`). Each answers the row it wrote. A family member who is a person is another
 * member of the caller's household, so a `family_members` answer that joined `users` would carry that member's canary; it is prepared
 * that way. An allergen profile is put on a family member the caller made first, through the real route.
 */
const ALLERGIES: Record<string, Create> = {
  "/api/allergies/family-members": { persisted: "SELECT count(*) FROM family_members WHERE id = $7 AND user_id = $1 AND household_member_id = $2 AND name = 'Canary kid'",
    prepare: async (f, call) => {
      const h = await householdOf(f.other, call, "Other's home");
      await call(f.caller, "/api/pantry/household/join", { inviteCode: h.inviteCode });
      return h.id;
    },
    body: (f) => ({ householdMemberId: f.other, name: "Canary kid", relationship: "child", species: "human" }), names: (_f, j) => String(j?.member?.id ?? "") },
  "/api/allergies/profiles": { persisted: "SELECT count(*) FROM allergen_profiles a JOIN family_members m ON m.id = a.family_member_id WHERE a.id = $7 AND a.family_member_id = $8 AND m.user_id = $1 AND a.allergen = 'canary peanut' AND a.severity = 'severe'",
    prepare: async (f, call) => String((await call(f.caller, "/api/allergies/family-members", { name: "Canary dog", species: "dog" })).member.id),
    body: (_f, x) => ({ familyMemberId: x, allergen: "Canary Peanut", severity: "severe" }), names: (_f, j) => String(j?.profile?.id ?? "") },
  "/api/allergies/substitutions": { persisted: "SELECT count(*) FROM user_substitution_preferences WHERE id = $7 AND user_id = $1 AND original_ingredient = 'canary butter' AND substitutes = '[\"olive oil\"]'::jsonb",
    body: () => ({ originalIngredient: "Canary Butter", substitutes: ["olive oil"] }), names: (_f, j) => String(j?.preference?.id ?? "") },
};
const ADAPTIVE_PLANNER: Record<string, Create> = {
  "/api/adaptive-planner/history": { persisted: "SELECT count(*) FROM adaptive_planner_snapshots WHERE id = $7 AND user_id = $1 AND week_key = 'canary-2026-W52'",
    body: () => ({ weekKey: "canary-2026-W52" }), names: (_f, j) => String(j?.item?.id ?? "") },
  "/api/adaptive-planner/profile": { persisted: "SELECT count(*) FROM adaptive_planner_profiles WHERE id = $7 AND user_id = $1 AND planner_mode = 'canary'",
    body: () => ({ plannerMode: "canary" }), names: (_f, j) => String(j?.item?.id ?? "") },
  "/api/adaptive-planner/personality": { persisted: "SELECT count(*) FROM nutrition_personality_profiles WHERE id = $7 AND user_id = $1 AND consistency_score = 7 AND preference_tags = ARRAY['canary']::text[]",
    body: () => ({ consistencyScore: 7, preferenceTags: ["canary"] }), names: (_f, j) => String(j?.item?.id ?? "") },
  "/api/adaptive-planner/objectives": { persisted: "SELECT count(*) FROM planner_objective_history WHERE id = $7 AND user_id = $1 AND objective_key = 'canary-objective'",
    body: () => ({ objectiveKey: "canary-objective" }), names: (_f, j) => String(j?.item?.id ?? "") },
  "/api/adaptive-planner/relationships": { persisted: "SELECT count(*) FROM planner_relationship_learning WHERE id = $7 AND user_id = $1 AND source_dimension = 'canary-a' AND target_dimension = 'canary-b'",
    body: () => ({ sourceDimension: "canary-a", targetDimension: "canary-b" }), names: (_f, j) => String(j?.item?.id ?? "") },
};

/**
 * The meal planner's member-owned creates (2026-12-26, `…KhTCFm`). Each writes one row for the caller and answers it, or answers its
 * new state. `family-profiles` is PAUSED below (GPT, #1967).
 */
const MEAL_PLANNER: Record<string, Create> = {
  "/api/meal-planner/prep-schedules": { persisted: "SELECT count(*) FROM meal_prep_schedules WHERE id = $7 AND user_id = $1 AND prep_day = 'canary-sunday'",
    body: () => ({ prepDay: "canary-sunday", notes: "canary prep" }), names: (_f, j) => String(j?.schedule?.id ?? "") },
  "/api/meal-planner/leftovers": { persisted: "SELECT count(*) FROM leftovers WHERE id = $7 AND user_id = $1 AND recipe_name = 'Canary soup'",
    body: () => ({ recipeName: "Canary soup", storedDate: "2026-12-20" }), names: (_f, j) => String(j?.leftover?.id ?? "") },
  "/api/meal-planner/grocery-list": { persisted: "SELECT count(*) FROM grocery_list_items WHERE id = $7 AND user_id = $1 AND ingredient_name = 'Canary salt'",
    body: () => ({ ingredientName: "Canary salt" }), names: (_f, j) => String(j?.item?.id ?? "") },
  // `parseDayStartDate` sets local midnight on a UTC-parsed date, so under a server time zone west of UTC (this suite's TZ is
  // America/New_York) "2026-12-20" is stored as the 19th. Every day shifts alike, so streak counts are unaffected; either day is accepted.
  "/api/meal-planner/streak/log": { persisted: "SELECT count(*) FROM meal_streaks WHERE user_id = $1 AND last_logged_date::text IN ('2026-12-19', '2026-12-20')",
    body: () => ({ date: "2026-12-20" }), names: () => '"currentStreak":1' },
  "/api/meal-planner/body-metrics": { persisted: "SELECT count(*) FROM body_metrics WHERE id = $7 AND user_id = $1 AND weight_lbs::numeric = 151",
    body: () => ({ date: "2026-12-20", weightLbs: 151 }), names: (_f, j) => String(j?.metric?.id ?? "") },
  "/api/meal-planner/history/favorite": { persisted: "SELECT count(*) FROM meal_favorites WHERE user_id = $1 AND meal_name = 'Canary oats' AND is_favorite = true",
    body: () => ({ mealName: "Canary oats", isFavorite: true }), names: () => '"success":true' },
  "/api/meal-planner/water": { persisted: "SELECT count(*) FROM water_logs WHERE user_id = $1 AND date::text = '2026-12-20' AND glasses_logged = 3",
    body: () => ({ date: "2026-12-20", glassesLogged: 3 }), names: () => '"glassesLogged":3' },
  // 2026-12-27 (`…KhTBPn`): the rest of the planner's member-owned writes. `settings` writes the caller's own users row and returns it
  // from the update, so an answer that passed that row through would carry the caller's canary hash.
  "/api/meal-planner/settings": { persisted: "SELECT count(*) FROM users WHERE id = $1 AND daily_calorie_goal = 1777",
    body: () => ({ dailyCalorieGoal: 1777, macroGoals: { protein: 101, carbs: 202, fat: 33 } }), names: () => '"dailyCalorieGoal":1777' },
  "/api/meal-planner/week/entry": { persisted: "SELECT count(*) FROM meal_plan_entries e JOIN meal_plans p ON p.id = e.meal_plan_id WHERE e.id = $7 AND p.user_id = $1 AND e.custom_name = 'Canary lunch'",
    body: () => ({ date: "2026-12-21", mealType: "lunch", name: "Canary lunch", calories: 410 }), names: (_f, j) => String(j?.entry?.id ?? "") },
  "/api/meal-planner/week/share-metadata": { persisted: "SELECT count(*) FROM meal_plan_week_shares WHERE user_id = $1 AND public_share_token = $7 AND visibility = 'public'",
    body: () => ({ date: "2026-12-21", visibility: "public", summaryFingerprint: "canary-fp" }), names: (_f, j) => String(j?.publicShareToken ?? "") },
  // A view of the other member's storefront: the event names them as creator.
  "/api/meal-planner/events": { persisted: "SELECT count(*) FROM meal_planner_analytics_events WHERE actor_user_id = $1 AND creator_id = $2 AND event_type = 'storefront_view'",
    body: (f) => ({ eventType: "storefront_view", creatorId: f.other }), names: () => '"ok":true' },
  // Each campaign answer must name the campaign written ($7 is the id read from the answer; Codex and Greptile on #1975).
  "/api/meal-planner/campaigns/saved": { persisted: "SELECT count(*) FROM user_nutrition_campaigns WHERE user_id = $1 AND campaign_id = 'canary-saved' AND campaign_id = $7 AND status = 'saved'",
    body: () => ({ campaignId: "canary-saved" }), names: (_f, j) => String(j?.savedCampaign?.campaignId ?? "") },
  "/api/meal-planner/campaigns/active": { persisted: "SELECT count(*) FROM user_nutrition_campaigns WHERE user_id = $1 AND campaign_id = 'canary-active' AND campaign_id = $7 AND status = 'active'",
    body: () => ({ campaignId: "canary-active" }), names: (_f, j) => String(j?.activeCampaign?.campaignId ?? "") },
  "/api/meal-planner/campaigns/active/complete": { persisted: "SELECT count(*) FROM user_nutrition_campaigns WHERE user_id = $1 AND campaign_id = 'canary-run' AND campaign_id = $7 AND status = 'completed'",
    prepare: async (f, call) => { await call(f.caller, "/api/meal-planner/campaigns/active", { campaignId: "canary-run" }); return ""; },
    body: () => ({}), names: (_f, j) => String(j?.completedCampaign?.campaignId ?? "") },
  // The other member's public recipe fits the caller's calorie goal (2000 / 4, +-200), so it is recommended and its row answered.
  "/api/meal-planner/meal-recommendations/generate": { persisted: "SELECT count(*) FROM meal_recommendations WHERE user_id = $1 AND recipe_id = $5 AND meal_type = 'dinner'",
    prepare: async (f, _call, fixture) => { await fixture("UPDATE recipes SET calories = 500 WHERE id = $1", [f.otherRecipe]); return ""; },
    body: () => ({ mealType: "dinner", targetDate: "2026-12-21" }), names: (f) => f.otherRecipe },
  // Premium only: the caller starts their own Nutrition trial through the real route first. The plan's entries join recipes, so the
  // other member's public recipe can be in the answer.
  // The other member's recipe is made the one eligible dinner (meal type, and calories within 200 of the 2000 goal for one meal), and the
  // plan's dinner must be that recipe, so the answer really carries a joined recipe (Greptile on #1977: a placeholder dinner passed).
  "/api/meal-planner/week/generate": { persisted: "SELECT count(*) FROM meal_plans p WHERE p.id = $7 AND p.user_id = $1 AND EXISTS (SELECT 1 FROM meal_plan_entries e WHERE e.meal_plan_id = p.id AND e.meal_type = 'dinner' AND e.recipe_id = $5)",
    prepare: async (f, call, fixture) => {
      await fixture("UPDATE recipes SET meal_type = 'dinner', calories = 2000 WHERE id = $1", [f.otherRecipe]);
      await call(f.caller, `/api/nutrition/users/${f.caller}/trial`);
      return "";
    },
    body: () => ({ date: "2026-12-21", days: 1, mealTypes: ["dinner"], alsoCreateGroceryList: true }),
    names: (f, j) => (j?.entries?.some((e: any) => (e?.recipeId ?? e?.recipe?.id) === f.otherRecipe) ? String(j?.plan?.id ?? "") : "") },
  // A reviewed assistant proposal that uses the other member's public recipe: one lunch, written into the caller's own week.
  "/api/meal-planner/week/assistant-apply": { persisted: "SELECT count(*) FROM meal_plan_entries e JOIN meal_plans p ON p.id = e.meal_plan_id WHERE p.id = $7 AND p.user_id = $1 AND e.recipe_id = $5 AND e.custom_name = 'Canary assist' AND e.source = 'ai-plan-assistant'",
    body: (f) => ({ operations: [{ date: "2026-12-22", mealType: "lunch", meal: { name: "Canary assist", recipeId: f.otherRecipe, calories: 300 } }] }),
    names: (_f, j) => (j?.applied === 1 ? String(j?.planId ?? "") : "") },
  // The caller's grocery item is in their pantry: the check marks it.
  "/api/meal-planner/grocery-list/check-pantry": { persisted: "SELECT count(*) FROM grocery_list_items WHERE id = $8 AND user_id = $1 AND is_pantry_item = true",
    prepare: async (f, call) => {
      await call(f.caller, "/api/pantry/items", { name: "Canary flour", quantity: 4 });
      return String((await call(f.caller, "/api/meal-planner/grocery-list", { ingredientName: "Canary flour" })).item.id);
    },
    body: () => ({}), names: () => '"matched":1' },
  // The caller's pantry item is below the threshold: it is added to their list.
  "/api/meal-planner/grocery-list/from-pantry": { persisted: "SELECT count(*) FROM grocery_list_items WHERE id = $7 AND user_id = $1 AND ingredient_name = 'Canary yeast' AND is_pantry_item = true",
    prepare: async (f, call) => { await call(f.caller, "/api/pantry/items", { name: "Canary yeast", quantity: 0.5 }); return ""; },
    body: () => ({}), names: (_f, j) => String(j?.added?.find((i: any) => i?.ingredientName === "Canary yeast")?.id ?? "") },
};

/**
 * The wedding planner's member-owned writes (2026-12-27, `…KhTAdu`). Five are Premium or Elite only, so the caller starts their own
 * cardless trial through the real route first (`wedding/subscription/trial`, itself a create here). Each answers what it saved. The
 * quote request is the one that touches another member: the other member's vendor listing is submitted through the real route, with
 * a business address of its own, and then published under that member; the answer names the vendor, so a listing serializer that let
 * `email`, or a join to its owner's `users` row, through would carry the business address or the owner's email and canary. Delivery is stubbed
 * (below), so no mail is sent; the stub records that the vendor's address was handed to it.
 */
/** The business address the quote's listing was given, so K6 can hold the delivery to exactly that one (Greptile on #2002). */
const quoteListing = { email: "", owner: "" };
const weddingTrial = (tier: "premium" | "elite") => async (f: Fixture, call: Call) => {
  await call(f.caller, "/api/wedding/subscription/trial", { tier });
  return "";
};
const WEDDING: Record<string, Create> = {
  "/api/wedding/subscription/trial": { persisted: "SELECT count(*) FROM wedding_intro_trials WHERE user_id = $1 AND tier = 'premium' AND revoked_at IS NULL AND expires_at > now()",
    body: () => ({ tier: "premium" }), names: () => '"currentTier":"premium"' },
  "/api/wedding/budget-settings": { persisted: "SELECT count(*) FROM wedding_budget_settings WHERE user_id = $1 AND budget_min = 12001 AND budget_max = 23002 AND guest_count = 87 AND allocations = '{\"canary\":40}'::jsonb",
    body: () => ({ budgetMin: 12001, budgetMax: 23002, guestCount: 87, allocations: { canary: 40 } }), names: () => '"budgetMax":23002' },
  "/api/wedding/planning-tasks": { persisted: "SELECT count(*) FROM wedding_planning_tasks WHERE user_id = $1 AND tasks @> '[{\"id\":\"canary-task\",\"label\":\"Book canary florist\"}]'::jsonb",
    body: () => ({ tasks: [{ id: "canary-task", label: "Book canary florist", completed: false }] }), names: () => '"canary-task"' },
  "/api/wedding/calendar-events": { persisted: "SELECT count(*) FROM wedding_calendar_events WHERE id::text = $7 AND user_id = $1 AND title = 'Canary tasting' AND event_date = '2027-03-14'",
    prepare: weddingTrial("premium"),
    body: () => ({ eventDate: "2027-03-14", eventTime: "15:30", title: "Canary tasting", type: "vendor" }), names: (_f, j) => String(j?.event?.id ?? "") },
  "/api/wedding/event-details": { persisted: "SELECT count(*) FROM wedding_event_details WHERE user_id = $1 AND partner1_name = 'Canary A' AND ceremony_location = 'Canary Hall'",
    prepare: weddingTrial("premium"),
    body: () => ({ details: { partner1Name: "Canary A", partner2Name: "Canary B", ceremonyDate: "2027-06-05", ceremonyLocation: "Canary Hall", useSameLocation: true } }),
    names: () => '"ceremonyLocation":"Canary Hall"' },
  "/api/wedding/registry-links": { persisted: "SELECT count(*) FROM wedding_registry_links WHERE user_id = $1 AND registry_links @> '[{\"name\":\"Canary registry\"}]'::jsonb",
    prepare: weddingTrial("premium"),
    body: () => ({ registryLinks: [{ id: 1, name: "Canary registry", url: "https://registry.example/canary", icon: "🎁" }] }), names: () => '"Canary registry"' },
  "/api/wedding/insights": { persisted: "SELECT count(*) FROM wedding_planning_insights WHERE user_id = $1 AND tips @> '[{\"id\":\"canary-tip\"}]'::jsonb AND actions @> '[{\"id\":\"canary-act\"}]'::jsonb",
    prepare: weddingTrial("elite"),
    body: () => ({ tips: [{ id: "canary-tip", title: "Canary tip", detail: "d" }], actions: [{ id: "canary-act", label: "Canary action" }] }), names: () => '"canary-tip"' },
  // A vendor's own submission, as a signed-in member: it is theirs and pending (#2003 made the route read the session).
  "/api/wedding/vendor-listings": { persisted: "SELECT count(*) FROM wedding_vendor_listings WHERE id::text = $7 AND user_id = $1 AND business_name = 'Canary Blooms' AND status = 'pending'",
    body: () => ({ businessName: "Canary Blooms", category: "florist", city: "Hartford", state: "CT", agree: true }), names: (_f, j) => String(j?.listing?.id ?? "") },
  "/api/wedding/vendor-quotes": { persisted: "SELECT count(*) FROM wedding_vendor_quotes WHERE id::text = $7 AND user_id = $1 AND vendor_id::text = $8 AND vendor_name = 'Other Canary Cakes'",
    prepare: async (f, call, fixture) => {
      // A business address of its own, not the owner's account email, so a delivery that joined `users` and mailed the owner is told
      // apart (Codex on #2002). It is still `@test.invalid`, so K2 flags it in any answer, as it flags the owner's own address.
      quoteListing.email = `${f.other}-business@test.invalid`;
      quoteListing.owner = `${f.other}@test.invalid`;
      const listing = await call(f.other, "/api/wedding/vendor-listings", {
        businessName: "Other Canary Cakes", category: "bakery", city: "Hartford", state: "CT", email: quoteListing.email, agree: true });
      const id = String(listing?.listing?.id ?? "");
      assert.ok(id, `the other member's listing was not made: ${JSON.stringify(listing)}`);
      // The submission route records its signed-in submitter (#2003), so the listing is already the other member's; publishing it is the
      // only step a fixture takes. Requiring that owner here means a route that dropped the submitter again fails this preparation.
      const published = await fixture("UPDATE wedding_vendor_listings SET status = 'published' WHERE id = $1::int AND user_id = $2 RETURNING id", [id, f.other]) as { rowCount?: number };
      assert.equal(published.rowCount, 1, "the other member's listing was not recorded as theirs");
      return id;
    },
    body: (_f, x) => ({ vendorId: Number(x), weddingDate: "2027-06-05", guestCount: 80, message: "Canary quote" }),
    names: (_f, j, x) => (String(j?.quote?.vendorId ?? "") === x && j?.delivered === true ? String(j?.quote?.id ?? "") : "") },
};

/**
 * The drinks member creates (2026-12-27, `…KhTAdu`): a custom drink, a submitted recipe and a free public collection. Each answers the
 * row it wrote, which carries `userId`; an answer that joined the author's `users` row would carry the caller's canary hash. The rest
 * of the drinks creator routes stay in NOT_YET. `challenges` among them: its schema wants `Date` objects, which JSON cannot carry, so
 * it refuses every request today, and it needs only a sign-in (see the record).
 */
const DRINKS: Record<string, Create> = {
  "/api/drinks/custom-drinks": { persisted: "SELECT count(*) FROM custom_drinks WHERE id = $7 AND user_id = $1 AND name = 'Canary shake' AND calories = 321",
    body: () => ({ name: "Canary shake", category: "protein-shakes", ingredients: [{ name: "canary oat", category: "grain", calories: 321, protein: 9, carbs: 40, fiber: 5, icon: "x" }],
      calories: 321, protein: "9.00", carbs: "40.00", fiber: "5.00", fat: "6.00" }),
    names: (_f, j) => String(j?.drink?.id ?? "") },
  "/api/drinks/submit": { persisted: "SELECT count(*) FROM drink_recipes WHERE slug = $7 AND user_id = $1 AND name = 'Canary Fizz'",
    body: () => ({ name: "Canary Fizz", ingredients: ["canary soda"], instructions: ["stir"], category: "mocktails" }),
    names: (_f, j) => String(j?.recipe?.slug ?? "") },
  "/api/drinks/collections": { persisted: "SELECT count(*) FROM drink_collections WHERE id::text = $7 AND user_id = $1 AND name = 'Canary shelf' AND access_type = 'public'",
    body: () => ({ name: "Canary shelf", isPublic: true, accessType: "public" }), names: (_f, j) => String(j?.collection?.id ?? "") },
};

/** Each create, with a body that succeeds and the id its answer must name (what it made, or what it touched). */
const CREATES: Record<string, Create> = {
  "/api/posts": { persisted: "SELECT count(*) FROM posts WHERE user_id = $1 AND caption = 'canary post'", body: () => ({ caption: "canary post", imageUrl: "/uploads/canary.png" }), names: (_f, j) => String(j?.id ?? j?.post?.id ?? "") },
  "/api/posts/comments": { persisted: "SELECT count(*) FROM comments WHERE user_id = $1 AND post_id = $3", body: (f) => ({ postId: f.otherPost, text: "canary comment" }), names: (f) => f.otherPost },
  "/api/posts/likes": { persisted: "SELECT count(*) FROM likes WHERE user_id = $1 AND post_id = $3", body: (f) => ({ postId: f.otherPost }), names: (f) => f.otherPost },
  "/api/posts/comments/likes": { persisted: "SELECT count(*) FROM comment_likes WHERE user_id = $1 AND comment_id = $4", body: (f) => ({ commentId: f.otherComment }), names: (f) => f.otherComment },
  // A follow answers its new state only ({"status":"following"}); that word is what it must say.
  "/api/posts/follows": { persisted: "SELECT count(*) FROM follows WHERE follower_id = $1 AND following_id = $2", body: (f) => ({ followingId: f.other }), names: () => "following" },
  "/api/recipes": { persisted: "SELECT count(*) FROM recipes WHERE post_id = $6 AND title = 'Canary stew'",
    body: (f) => ({ postId: f.callerPost, title: "Canary stew", ingredients: ["water"], instructions: ["boil"] }),
    names: (f) => f.callerPost,
  },
  "/api/reviews": { persisted: "SELECT count(*) FROM recipe_reviews WHERE user_id = $1 AND recipe_id = $5", body: (f) => ({ recipeId: f.otherRecipe, rating: 4, reviewText: "canary review" }), names: (f) => f.otherRecipe },
  "/api/bites": { persisted: "SELECT count(*) FROM stories WHERE user_id = $1", body: () => ({ imageUrl: "/uploads/canary-bite.png", mediaType: "image", caption: "canary bite" }), names: (_f, j) => String(j?.id ?? j?.bite?.id ?? "") },
  "/api/dm/threads": { persisted: "SELECT count(*) FROM dm_participants a JOIN dm_participants b ON b.thread_id = a.thread_id WHERE a.user_id = $1 AND b.user_id = $2", body: (f) => ({ participantIds: [f.other] }), names: (_f, j) => String(j?.threadId ?? "") },
  "/api/clubs": { persisted: "SELECT count(*) FROM clubs WHERE creator_id = $1", body: () => ({ name: `Canary club ${randomUUID().slice(0, 6)}`, description: "d", category: "general", isPublic: true }), names: (_f, j) => String(j?.id ?? j?.club?.id ?? "") },
  "/api/remixes": { persisted: "SELECT count(*) FROM recipe_remixes WHERE user_id = $1 AND original_recipe_id = $5",
    body: (f) => ({ originalRecipeId: f.otherRecipe, remixedRecipeId: "__CALLER_RECIPE__", remixType: "variation", changes: { addedIngredients: ["salt"] }, isPublic: true }),
    names: (f) => f.otherRecipe,
  },
  "/api/duets/create": { persisted: "SELECT count(*) FROM recipe_duets WHERE duet_user_id = $1 AND original_recipe_id = $5", body: (f) => ({ originalRecipeId: f.otherRecipe, originalUserId: f.other, duetImageUrl: "/uploads/canary-duet.png", caption: "duet" }), names: (f) => f.otherRecipe },
  // The create writes the competition AND the caller's host participant row; both must exist, and the `{ id }` it answers must be that
  // competition's (Greptile on #1936: the participant's id, or an invented one, passed before).
  "/api/competitions": { persisted: "SELECT count(*) FROM competitions c JOIN competition_participants p ON p.competition_id = c.id AND p.user_id = $1 AND p.role = 'host' WHERE c.id = $7 AND c.creator_id = $1 AND c.title = 'Canary cook-off'",
    body: () => ({ title: "Canary cook-off", themeName: "soup", timeLimitMinutes: 30, minOfficialVoters: 2 }), names: (_f, j) => String(j?.id ?? "") },
  // Analytics (2026-12-26, `…KhTBuY`), now that #1937 made the taste-profile update work. Both answer only `{"success":true}`, so the row
  // is the proof: the score and list sent are stored for the caller, and the timing names the other member's recipe.
  "/api/analytics/update-taste-profile": { persisted: "SELECT count(*) FROM taste_profiles WHERE user_id = $1 AND sweet_score = 61 AND salty_score IS NULL AND favorite_ingredients = '[\"canary basil\"]'::jsonb",
    body: () => ({ tasteScores: { sweet: 61 }, preferences: { favoriteIngredients: ["canary basil"] } }), names: () => '"success":true' },
  "/api/analytics/log-recipe-timing": { persisted: "SELECT count(*) FROM recipe_timing_log WHERE user_id = $1 AND recipe_id = $5",
    body: (f) => ({ recipeId: f.otherRecipe, context: { source: "canary" } }), names: () => '"success":true' },
  "/api/cook-together/create": { persisted: "SELECT count(*) FROM cook_together_sessions WHERE host_user_id = $1 AND recipe_id = $5", body: (f) => ({ recipeId: f.otherRecipe, title: "Canary cook-along" }), names: (f) => f.otherRecipe },
  ...PANTRY,
  ...ALLERGIES,
  ...ADAPTIVE_PLANNER,
  ...MEAL_PLANNER,
  ...WEDDING,
  ...DRINKS,
};

/**
 * Parameterless POSTs not yet called with a valid body here. Each is still called with an empty body by write-path-sweep (C1). The
 * list can only shrink: K3 fails on a route that is gone, and on a new route that is in neither list.
 */
/**
 * Parameterless POSTs that cannot yet be called successfully on this database, with why. Counted as covered by K3, and each reason
 * names what would move it into CREATES.
 */
const BLOCKED: Record<string, string> = {
  // Empty again since 2026-12-26: `/api/meal-planner/family-profiles` was here (#1967) until it was paused below. `/api/competitions` was here (0002's table, no creator_id, 409) until the declared tables were built below.
};

/**
 * Creates that are paused on purpose, called with a body that would succeed if they were not. Each must refuse with its code and write
 * nothing (K4), and its answer is scanned like any other (K2). Counted as covered by K3. Moving one back to CREATES is resuming it.
 */
const PAUSED: Record<string, { code: string; body: () => Record<string, unknown>; unwritten: string }> = {
  // GPT, #1536 2026-12-26 13:39 UTC: any member could overwrite the shared allergen list that check-barcode reads for everyone.
  "/api/allergies/product-allergens": { code: "PRODUCT_ALLERGEN_WRITES_PAUSED",
    body: () => ({ barcode: "canary-paused-barcode", productName: "Canary bar", allergens: ["peanut"] }),
    unwritten: "SELECT count(*) FROM product_allergens WHERE barcode = 'canary-paused-barcode'" },
  // GPT, #1967 2026-12-26 21:38 UTC: it linked any member's family member, which GET /family-profiles joined; and it could not succeed
  // (no `name`). Its own suite, family-meal-profile-privacy, proves the refusal for an own and another member's family member.
  "/api/meal-planner/family-profiles": { code: "FAMILY_MEAL_PROFILE_CREATE_PAUSED",
    body: () => ({ familyMemberId: "canary-paused-family-member", preferences: ["canary"] }),
    unwritten: "SELECT count(*) FROM family_meal_profiles" },
};

/**
 * POSTs that write no row, called with a body that succeeds (2026-12-27, `…KhTBgx`; the record's Next item 3 from `…KhTBPn`). K1 cannot
 * hold them, because there is no row to find. K5 holds them instead: each answers 2xx with the shape it was asked for, so a refusal
 * cannot pass for an answer, and K2 scans that answer like any other. Read in the code on 2026-12-27: both build their answer from the
 * body and a fixed table, or from OpenAI's text when a key is set, and neither queries the database.
 */
const NO_ROW: Record<string, { body: () => Record<string, unknown>; answered: (json: any) => boolean }> = {
  "/api/meal-planner/ai/nutrition-lookup": { body: () => ({ mealName: "eggs and toast", servingSize: "1 plate" }),
    answered: (j) => Number.isFinite(j?.calories) && j.calories > 0 && typeof j?.servingSize === "string" },
  "/api/meal-planner/ai/recipe-suggestions": { body: () => ({ mealType: "dinner", calorieGoal: 2000, dietaryPreferences: ["canary"], count: 2 }),
    answered: (j) => Array.isArray(j?.recipes) && j.recipes.length > 0 && j.recipes.every((r: any) => typeof r?.name === "string" && r.name) },
};

const NOT_YET_FILE = new URL("./create-answer-canary.not-yet.json", import.meta.url);

if (!PG_URL) {
  test("create answer canary (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { readFileSync } = await import("node:fs");
  const NOT_YET: string[] = JSON.parse(readFileSync(NOT_YET_FILE, "utf8"));
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const { installSecretCanary } = await import("../test-support/secret-canary");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "create_canary");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  // Before any member row exists, so every one of them carries a password hash and a phone.
  const canary = await installSecretCanary(local, randomUUID().slice(0, 8));
  // Production's competition tables, not 0002's: the shared builder makes them since 2026-12-27 (test-support/competition-tables.ts).
  // pantry_household_members: this suite added production's `created_at` here until Drizzle declared it (2026-12-27, `…KhTBgx`).
  process.env.DATABASE_URL ||= "postgres://u:p@create-canary.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  // The quote request's delivery: recorded, never mailed. The vendor's address must be the one handed over (WEDDING above).
  const quoteMail: Array<{ vendorTo?: string }> = [];
  const { quoteDelivery } = await import("./wedding-vendor-quotes");
  quoteDelivery.send = async (params) => { quoteMail.push(params); };
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;
  const parameterless = enumerateMethod(stack, "post").paths.filter((p) => !p.includes(":") && !p.includes("*")).sort();

  const member = async (tag: string) => {
    const id = `${tag}-${randomUUID().slice(0, 12)}`;
    // A complete, public row: the trigger gives it a canary hash and phone.
    await local.query(`INSERT INTO users (id, username, email, display_name, is_private) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text, false)`, [id]);
    return id;
  };
  const post = async (userId: string) =>
    (await local.query(`INSERT INTO posts (user_id, caption, image_url) VALUES ($1, 'fixture', '/uploads/fixture.png') RETURNING id`, [userId])).rows[0].id as string;
  const recipeOn = async (postId: string, title: string) =>
    (await local.query(`INSERT INTO recipes (post_id, title, ingredients, instructions) VALUES ($1, $2, '["a"]'::jsonb, '["b"]'::jsonb) RETURNING id`, [postId, title])).rows[0].id as string;

  const prepCall: Call = async (as, path, body = {}) => {
    const r = await fetch(base() + path, {
      method: "POST", headers: { ...testAuthHeader(as), "content-type": "application/json" }, body: JSON.stringify(body),
      redirect: "manual", signal: AbortSignal.timeout(15_000),
    });
    const text = await r.text();
    assert.ok(r.ok, `preparing: POST ${path} as ${as} -> ${r.status}: ${text.slice(0, 300)}`);
    return JSON.parse(text);
  };

  const results = new Map<string, { status: number; text: string; named: boolean; rows: number; leaks: string[] }>();
  const pausedResults = new Map<string, { status: number; code: string; rows: number; text: string; leaks: string[] }>();
  const noRowResults = new Map<string, { status: number; answered: boolean; text: string; leaks: string[] }>();

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const [route, create] of Object.entries(CREATES)) {
      // Fresh people per route, so one create's side effects (a follow, a thread, a like) cannot change the next one's answer.
      const other = await member("canary-other");
      const otherPost = await post(other);
      const otherRecipe = await recipeOn(otherPost, "Other's recipe");
      const otherComment = (await local.query(`INSERT INTO comments (post_id, user_id, content) VALUES ($1, $2, 'fixture comment') RETURNING id`, [otherPost, other])).rows[0].id as string;
      const caller = await member("canary-caller");
      const callerPost = await post(caller);
      const f: Fixture = { other, otherPost, otherComment, otherRecipe, caller, callerPost };
      const x = create.prepare ? await create.prepare(f, prepCall, (text, params) => local.query(text, params as any[])) : "";
      let body = create.body(f, x);
      if (body.remixedRecipeId === "__CALLER_RECIPE__") body = { ...body, remixedRecipeId: await recipeOn(await post(caller), "Caller's remix") };
      const r = await fetch(base() + route, {
        method: "POST", headers: { ...testAuthHeader(caller), "content-type": "application/json" }, body: JSON.stringify(body),
        redirect: "manual", signal: AbortSignal.timeout(15_000),
      });
      const text = await r.text();
      let json: unknown = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      const id = create.names(f, json, x);
      // Proof the create really ran (Codex and Greptile, #1928): the row it writes for this caller exists, which an answer that merely
      // echoes the body, or invents an id, cannot fake.
      // All eight are typed up front, so a query that uses only some of them still runs.
      const typed = `WITH _params AS (SELECT $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text, $8::text) ${create.persisted}`;
      const rows = Number((await local.query(typed, [caller, other, otherPost, otherComment, otherRecipe, callerPost, id, x])).rows[0].count);
      results.set(route, { status: r.status, text: text.replace(/\s+/g, " ").slice(0, 300), named: Boolean(id) && text.includes(id), rows, leaks: await canary.scan(text, caller) });
    }
    for (const [route, paused] of Object.entries(PAUSED)) {
      const caller = await member("canary-paused");
      const r = await fetch(base() + route, {
        method: "POST", headers: { ...testAuthHeader(caller), "content-type": "application/json" }, body: JSON.stringify(paused.body()),
        redirect: "manual", signal: AbortSignal.timeout(15_000),
      });
      const text = await r.text();
      let code = "";
      try { code = String(JSON.parse(text)?.code ?? ""); } catch { /* not JSON */ }
      const rows = Number((await local.query(paused.unwritten)).rows[0].count);
      pausedResults.set(route, { status: r.status, code, rows, text: text.replace(/\s+/g, " ").slice(0, 300), leaks: await canary.scan(text, caller) });
    }
    for (const [route, call] of Object.entries(NO_ROW)) {
      const caller = await member("canary-norow");
      const r = await fetch(base() + route, {
        method: "POST", headers: { ...testAuthHeader(caller), "content-type": "application/json" }, body: JSON.stringify(call.body()),
        redirect: "manual", signal: AbortSignal.timeout(15_000),
      });
      const text = await r.text();
      let json: unknown = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      noRowResults.set(route, { status: r.status, answered: call.answered(json), text: text.replace(/\s+/g, " ").slice(0, 300), leaks: await canary.scan(text, caller) });
    }
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("K1 every create succeeds with its body, wrote its row for the caller, and its answer names what it made or touched", () => {
    const wrong = [...results].filter(([, r]) => r.status < 200 || r.status > 299 || !r.named || r.rows < 1)
      .map(([route, r]) => `${route} -> ${r.status} named=${r.named} rows=${r.rows}: ${r.text}`);
    assert.deepEqual(wrong, []);
    assert.equal(results.size, Object.keys(CREATES).length);
  });

  test("K2 no create's answer carries a password hash, or another member's phone or email, to the member who made it", () => {
    const leaks = [...results, ...pausedResults, ...noRowResults].flatMap(([route, r]) => r.leaks.map((what) => `${route}: ${what}`));
    assert.deepEqual(leaks, []);
    // Every call was scanned: a map that silently came up short would scan nothing.
    assert.equal(results.size + pausedResults.size + noRowResults.size, Object.keys(CREATES).length + Object.keys(PAUSED).length + Object.keys(NO_ROW).length);
  });

  test("K3 every parameterless POST is called here or listed in NOT_YET, and NOT_YET lists nothing that is gone", () => {
    assert.ok(parameterless.length >= 144, `only ${parameterless.length} parameterless POST paths -- the walk stopped seeing routers`);
    const covered = new Set([...Object.keys(CREATES), ...Object.keys(BLOCKED), ...Object.keys(PAUSED), ...Object.keys(NO_ROW), ...NOT_YET]);
    assert.deepEqual(parameterless.filter((p) => !covered.has(p)), [], "a new parameterless POST: add it to CREATES with a valid body, or to NOT_YET");
    assert.deepEqual([...covered].filter((p) => !parameterless.includes(p)), [], "listed but no longer served: remove it");
    assert.deepEqual(NOT_YET.filter((p) => p in CREATES || p in BLOCKED || p in PAUSED || p in NO_ROW), [], "in two lists");
    assert.deepEqual(Object.keys(PAUSED).filter((p) => p in CREATES || p in BLOCKED), [], "paused and also a create");
    assert.deepEqual(Object.keys(NO_ROW).filter((p) => p in CREATES || p in BLOCKED || p in PAUSED), [], "no-row and also in another list");
  });

  test("K4 every paused create refuses with its code and writes nothing", () => {
    const wrong = [...pausedResults].filter(([route, r]) => r.status !== 503 || r.code !== PAUSED[route].code || r.rows !== 0)
      .map(([route, r]) => `${route} -> ${r.status} code=${r.code} rows=${r.rows}: ${r.text}`);
    assert.deepEqual(wrong, []);
    assert.equal(pausedResults.size, Object.keys(PAUSED).length);
  });

  test("K5 every no-row POST succeeds with its body and answers what it was asked", () => {
    // Held to the fallback, so no call here reached OpenAI (Codex and Greptile on #1982).
    assert.equal(process.env.OPENAI_API_KEY, undefined, "an OpenAI key is set: these calls could reach OpenAI");
    const wrong = [...noRowResults].filter(([, r]) => r.status < 200 || r.status > 299 || !r.answered)
      .map(([route, r]) => `${route} -> ${r.status} answered=${r.answered}: ${r.text}`);
    assert.deepEqual(wrong, []);
    assert.equal(noRowResults.size, Object.keys(NO_ROW).length);
  });

  test("K6 the quote request went to the vendor's own listed address, and only there", () => {
    // K1 already holds `delivered: true`; this holds where it went, so a stub that was never called cannot be how it passed.
    assert.equal(results.get("/api/wedding/vendor-quotes")?.status, 200);
    assert.equal(quoteMail.length, 1, `quote deliveries: ${JSON.stringify(quoteMail)}`);
    // Exactly the listing's own address: every fixture member's address has the same shape, so a pattern would pass a wrong one.
    assert.ok(quoteListing.email, "the quote's listing was never prepared");
    assert.equal(quoteMail[0].vendorTo, quoteListing.email);
    assert.notEqual(quoteListing.email, quoteListing.owner, "the listing's address must differ from its owner's, or K6 cannot tell them apart");
  });
}
