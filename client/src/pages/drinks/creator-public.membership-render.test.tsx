/**
 * The creator page is where a member buys a membership, and for at least as long as #1576's subrouter defect it
 * could not render for the people it sells to. The member-only collection card evaluated
 * `joinMembershipMutation.isPending` -- a name nothing defined -- for any signed-in viewer without an active
 * membership, so React threw a ReferenceError while rendering the page that holds the Join button. tsc had
 * reported it as TS2304 the whole time; nothing read it.
 *
 * Rendered with the real page, the real react-query cache and the real router (server renderer: no DOM here, so
 * no effects and no fetches -- the cache is seeded with what the API would have answered).
 */
import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";

// Some of the page's components rely on Vite's automatic JSX runtime; tsx compiles to React.createElement.
(globalThis as any).React ??= React;
// The membership-status query key reads window.location.search during render.
(globalThis as any).window ??= { location: { search: "", pathname: "/drinks/creator/creator-1", href: "http://localhost/drinks/creator/creator-1" } };

const { UserContext } = await import("@/contexts/UserContext");
const { default: PublicDrinkCreatorPage } = await import("./creator-public");

const CREATOR = "creator-1";
const MEMBER_COLLECTION = { id: "col-members", name: "Members Shelf", description: null, isPublic: true, accessType: "membership_only", isPremium: true, priceCents: 0, itemsCount: 4, ownedByViewer: false };

function render(user: { id: string } | null, membershipActive: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const viewer = user?.id ?? "";
  client.setQueryData(["/api/drinks/creators", CREATOR], {
    ok: true, userId: CREATOR, username: "maker", avatar: null, followerCount: 3, totalCreated: 2, totalRemixesReceived: 0,
    totalGroceryAdds: 0, topDrink: null, mostRemixedDrinks: [], recentRemixActivity: [], recentItems: [],
  });
  client.setQueryData(["/api/drinks/collections/public", CREATOR], { ok: true, collections: [MEMBER_COLLECTION] });
  client.setQueryData(["/api/drinks/creators/membership/status", CREATOR, viewer, ""], {
    ok: true, creatorUserId: CREATOR,
    plan: { id: "plan-1", creatorUserId: CREATOR, name: "Inner Circle", description: null, priceCents: 500, billingInterval: "monthly", isActive: true, benefits: [] },
    membership: membershipActive ? { id: "m-1", status: "active", endsAt: null, accessActive: true } : null,
    checkout: null,
  });
  return renderToString(
    React.createElement(QueryClientProvider, { client },
      React.createElement(UserContext.Provider, { value: { user, loading: false, sessionStatus: "ready" } as any },
        React.createElement(Router as React.ComponentType<any>, { ssrPath: `/drinks/creator/${CREATOR}` },
          React.createElement(PublicDrinkCreatorPage)))),
  );
}

test("a signed-in member without a membership can render the page that sells them one", () => {
  const html = render({ id: "viewer-1" }, false);
  assert.ok(html.includes("Members Shelf"), "the member-only collection card was not rendered, so this proves nothing about it");
  // The card's own CTA: the same checkout the plan card uses, not a mutation that does not exist.
  const card = html.slice(html.indexOf("Members Shelf"));
  assert.match(card, /Join membership/i, "the member-only card must offer the membership checkout");
});

test("an active member sees member access instead of a Join button on that card", () => {
  const html = render({ id: "viewer-1" }, true);
  const card = html.slice(html.indexOf("Members Shelf"));
  assert.match(card, /Open member collection/);
});

test("a signed-out visitor is sent to sign in", () => {
  const html = render(null, false);
  const card = html.slice(html.indexOf("Members Shelf"));
  assert.match(card, /Sign in to join/);
});
