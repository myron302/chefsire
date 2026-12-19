import test from "node:test";
import assert from "node:assert/strict";
import { buildAnalyticsCards, buildMainStatsCards, DEFAULT_DASHBOARD_STATS } from "./storeDashboard";

test("seller analytics do not invent a monthly revenue figure or weekly trend", () => {
  const stats = { ...DEFAULT_DASHBOARD_STATS, totalSales: 1, totalViews: 8, revenue: 19.34 };
  const cards = buildAnalyticsCards(stats);
  assert.deepEqual(cards.filter(({ label }) => /revenue/i.test(label)).map(({ label, value, sub }) => ({ label, value, sub })), [
    { label: "Revenue", value: "$19.34", sub: "All time, not a payout balance" },
  ]);
  const views = buildMainStatsCards(stats).find(({ label }) => label === "Store Views");
  assert.equal(views?.value, 8);
  assert.equal(views?.sub, "All time");
});
