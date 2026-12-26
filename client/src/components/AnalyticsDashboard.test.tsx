import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * The analytics dashboard shows only what the member's own data says (GPT's 2026-12-25 17:36 ET gate on #1536: "don't show fabricated
 * trends"). Before, on `main` at 47cbd909: "Recipes This Week" always said "+12% vs last period" and "Avg Cost/Recipe" "-5% vs last
 * period", both written into the component; the card titled "Current Streak" showed the LONGEST streak; a missing taste score showed
 * as 50/100 and a real 0 did too (`|| 50`); and "Export Report" was a button with no handler.
 *
 * The server half (the all-time block scoped to the caller; the taste-profile update) is analytics-honesty.postgres.test.ts.
 */
(globalThis as { React?: typeof React }).React = React;
const { UserContext } = await import("@/contexts/UserContext");
const { AnalyticsDashboard } = await import("./AnalyticsDashboard");

const DASHBOARD = {
  today: null,
  week: { recipes_this_week: "3", calories_this_week: 1200 },
  month: {},
  allTime: { total_unique_recipes: "2", total_recipe_makes: "3", longest_streak: 6 },
  tasteProfile: { sweet_score: 70, salty_score: 0, sour_score: null, bitter_score: 40, umami_score: 55, spicy_score: 20, profile_confidence: "0.40" },
  recentActivity: [],
};

const render = (dashboard: unknown = DASHBOARD) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["/api/analytics/dashboard"], dashboard);
  client.setQueryData(["/api/analytics/cost-analysis", "month"], { avgCostPerRecipe: 4.5, totalSpent: 13.5, totalRecipes: 3, dailyCosts: [] });
  client.setQueryData(["/api/analytics/nutrition-trends", "month"], { trends: [] });
  client.setQueryData(["/api/analytics/category-breakdown", "month"], { categories: {} });
  client.setQueryData(["/api/analytics/ingredient-usage"], { topIngredients: [] });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <UserContext.Provider value={{ user: { id: "u1", username: "cook" }, loading: false, sessionStatus: "authenticated" } as any}>
        <AnalyticsDashboard />
      </UserContext.Provider>
    </QueryClientProvider>,
  );
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

test("D1 no stat card claims a change nothing computed", () => {
  const page = text(render());
  assert.match(page, /Recipes This Week 3/, page);
  assert.match(page, /Avg Cost\/Recipe \$4\.50/, page);
  assert.doesNotMatch(page, /vs last period/, page);
  assert.doesNotMatch(page, /[+-]\d+%/, page);
});

test("D2 the streak card says what it shows: the longest streak, all time", () => {
  const page = text(render());
  assert.match(page, /Longest Streak 6 days all time/, page);
  assert.doesNotMatch(page, /Current Streak/, page);
});

test("D3 a taste score is the stored one, 0 included, and a missing one is not invented", () => {
  const page = text(render());
  assert.match(page, /Sweet 70\/100/, page);
  assert.match(page, /Salty 0\/100/, "a real 0 is shown as 0, not 50");
  assert.match(page, /Sour Not set/, "a missing score is shown as missing");
  assert.doesNotMatch(page, /50\/100/, page);
});

test("D4 there is no Export Report button, since nothing exports", () => {
  assert.doesNotMatch(text(render()), /Export Report/);
});
