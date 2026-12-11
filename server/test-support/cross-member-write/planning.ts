/**
 * Cross-member PATCH/PUT cases: planning -- the meal planner (recommendations, prep, leftovers, grocery list, family profiles), meal-plan
 * blueprints, allergies, nutrition goals and the pantry. See server/routes/cross-member-write.postgres.test.ts for what each case proves.
 *
 * The grocery-list PATCHes are defined twice: server/routes/grocery-list.ts and server/routes/meal-planner-advanced.ts. Only the latter is
 * mounted (routes/index.ts never imports grocery-list.ts), so these cases exercise meal-planner-advanced's handlers.
 */
import type { CaseModule } from "./types";

const mod: CaseModule = {
  name: "planning",
  cases: ({ U, insert, rows, byId, other, call }) => ({
    // ---------------------------------------------------------------- meal planner (owner-scoped UPDATE ... WHERE user_id = me)
    "PATCH /api/meal-planner/meal-recommendations/:id/accept": { seed: async () => {
      const r = await insert("meal_recommendations", { user_id: U.owner, recommendation_type: "goal_based", score: "0.80", reason: "fixture" });
      return { url: `/api/meal-planner/meal-recommendations/${r.id}/accept`, body: {}, probe: byId("meal_recommendations", r.id), attempts: other(404, [
        { as: "other", body: { userId: U.owner }, status: 404, why: "a userId in the body is not read" },
      ]) };
    } },
    "PATCH /api/meal-planner/meal-recommendations/:id/dismiss": { seed: async () => {
      const r = await insert("meal_recommendations", { user_id: U.owner, recommendation_type: "seasonal", score: "0.50", reason: "fixture" });
      return { url: `/api/meal-planner/meal-recommendations/${r.id}/dismiss`, body: {}, probe: byId("meal_recommendations", r.id), attempts: other(404) };
    } },
    "PATCH /api/meal-planner/prep-schedules/:id/complete": { seed: async () => {
      const s = await insert("meal_prep_schedules", { user_id: U.owner, prep_day: "sunday" });
      return { url: `/api/meal-planner/prep-schedules/${s.id}/complete`, body: {}, probe: byId("meal_prep_schedules", s.id), attempts: other(404) };
    } },
    "PATCH /api/meal-planner/leftovers/:id/consume": { seed: async () => {
      const l = await insert("leftovers", { user_id: U.owner, recipe_name: "Fixture stew", stored_date: new Date() });
      return { url: `/api/meal-planner/leftovers/${l.id}/consume`, body: { wasted: true }, probe: byId("leftovers", l.id), attempts: other(404) };
    } },
    "PATCH /api/meal-planner/grocery-list/:id": { seed: async () => {
      const g = await insert("grocery_list_items", { user_id: U.owner, ingredient_name: "Fixture milk" });
      return { url: `/api/meal-planner/grocery-list/${g.id}`, body: { ingredientName: "Oat milk", purchased: true }, probe: byId("grocery_list_items", g.id), attempts: other(404, [
        { as: "customer", status: 404 },
        { as: "other", body: { ingredientName: "Oat milk", userId: U.other }, status: 400, why: "the .strict() patch contract refuses a userId outright" },
      ]) };
    } },
    "PATCH /api/meal-planner/grocery-list/:id/purchase": { seed: async () => {
      const g = await insert("grocery_list_items", { user_id: U.owner, ingredient_name: "Fixture eggs" });
      return { url: `/api/meal-planner/grocery-list/${g.id}/purchase`, body: { actualPrice: 3.5 }, probe: byId("grocery_list_items", g.id), attempts: other(404, [
        { as: "other", body: { toggle: true, actualPrice: 3.5 }, status: 404, why: "the toggle path reads the current row owner-scoped first" },
      ]) };
    } },
    "PATCH /api/meal-planner/family-profiles/:id": { seed: async () => {
      const p = await insert("family_meal_profiles", { user_id: U.owner, name: "Fixture kid" });
      const mine = await insert("family_members", { user_id: U.other, name: "Attacker's own child" });
      return { url: `/api/meal-planner/family-profiles/${p.id}`, body: { name: "Renamed kid", calorieTarget: 1600 }, probe: byId("family_meal_profiles", p.id), attempts: other(404, [
        { as: "other", body: { name: "Renamed kid", familyMemberId: mine.id }, status: 400, why: "the .strict() contract refuses familyMemberId, even the attacker's own" },
        { as: "other", body: { name: "Renamed kid", userId: U.other }, status: 400, why: "the .strict() contract refuses userId" },
      ]) };
    } },

    // ---------------------------------------------------------------- meal-plan blueprint (creator's, may be priced)
    "PATCH /api/meal-plans/:id": { seed: async () => {
      // A draft (only drafts are editable, by the creator) that was sold before it was unpublished. The buyer holds a VERIFIED paid
      // purchase, the strongest relation anyone but the creator can have: it grants "full" access to the contents (meal-plan-access.ts).
      // Until 2026-12-11 this row was a bare purchase (payment_status 'unverified', the column default), which is no entitlement at all,
      // so "a buyer of the plan" below overstated what was being refused.
      const b = await insert("meal_plan_blueprints", { creator_id: U.owner, title: "Fixture draft blueprint", price_in_cents: 500, status: "draft" });
      await insert("meal_plan_purchases", {
        user_id: U.customer, blueprint_id: b.id, price_paid_cents: 500, payment_status: "verified_paid", acquisition_type: "paid",
        payment_provider: "square", provider_payment_id: `xw-pay-${b.id}`, provider_payment_status: "COMPLETED", payment_verified_at: new Date(),
      });
      // Proof the buyer really is entitled, so the 404 below is about editing and not about seeing: a draft is "none" to anyone else.
      const seen = await call("GET", `/api/meal-plans/${b.id}`, "customer");
      if (seen.status !== 200) throw new Error(`the verified buyer cannot read the draft they bought (${seen.status}), so the fixture is not an entitlement`);
      return { url: `/api/meal-plans/${b.id}`, body: { title: "Rewritten blueprint", priceInCents: 0 }, probe: byId("meal_plan_blueprints", b.id), attempts: other(404, [
        { as: "customer", status: 404, why: "a verified buyer, who may read the whole plan, still does not get to edit it" },
        { as: "other", body: { title: "Rewritten blueprint", creatorId: U.other }, status: 404, why: "a creatorId in the body is not read" },
      ]) };
    } },

    // ---------------------------------------------------------------- allergies (family member is the parent)
    "PUT /api/allergies/family-members/:id": { seed: async () => {
      const m = await insert("family_members", { user_id: U.owner, name: "Fixture child" });
      return { url: `/api/allergies/family-members/${m.id}`, body: { name: "Renamed child", notes: "edited" }, probe: byId("family_members", m.id), attempts: other(404, [
        { as: "other", body: { name: "Renamed child", userId: U.other }, status: 404, why: "a userId in the body is not read" },
      ]) };
    } },
    "PUT /api/allergies/profiles/:id": { seed: async () => {
      const m = await insert("family_members", { user_id: U.owner, name: "Fixture child" });
      const a = await insert("allergen_profiles", { family_member_id: m.id, allergen: "peanut", severity: "severe" });
      const mine = await insert("family_members", { user_id: U.other, name: "Attacker's own child" });
      return { url: `/api/allergies/profiles/${a.id}`, body: { severity: "mild", notes: "edited" }, probe: byId("allergen_profiles", a.id), attempts: other(404, [
        { as: "other", body: { severity: "mild", familyMemberId: mine.id, family_member_id: mine.id }, status: 404,
          why: "ownership is the profile's OWN family member's user; naming the attacker's own member in the body is not read" },
      ]) };
    } },

    // ---------------------------------------------------------------- nutrition goals (user row; the owner's id in the path is the attack)
    "PUT /api/nutrition/users/:id/goals": { seed: async () => ({
      url: `/api/nutrition/users/${U.owner}/goals`,
      body: { dailyCalorieGoal: 1800, dietaryRestrictions: ["fixture"] },
      probe: rows(`SELECT id, daily_calorie_goal, macro_goals, dietary_restrictions FROM users WHERE id = $1`, U.owner),
      attempts: other(403, [{ as: "customer", status: 403 }]),
    }) },

    // ---------------------------------------------------------------- pantry
    "PUT /api/pantry/pantry/:itemId": { seed: async () => {
      const p = await insert("pantry_items", { user_id: U.owner, name: "Fixture sugar" });
      return { url: `/api/pantry/pantry/${p.id}`, body: { name: "Brown sugar", notes: "edited" }, probe: byId("pantry_items", p.id), attempts: other(404, [
        { as: "other", body: { name: "Brown sugar", userId: U.other, user_id: U.other }, status: 404, why: "a userId in the body is stripped, not read" },
      ]) };
    } },
  }),
};
export default mod;
