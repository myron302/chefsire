import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";

/**
 * The "Complete Your Profile" checklist on a member's own profile counts only what a member can set, under the names the owner's own
 * row has (GPT, #1536, 2026-12-21 12:38 and 2026-12-25 17:36 ET). Before: it read `user.avatarUrl` (the row has `avatar`), and asked
 * for a location and a website that no field holds and no page edits, so a member with a photo, a name and a bio was shown 40%, told
 * to add the photo they had, and promised "full features" that nothing locks.
 */
(globalThis as { React?: typeof React }).React = React;
const { UserContext } = await import("@/contexts/UserContext");
const { ProfileCompletion } = await import("./ProfileCompletion");

const render = (user: Record<string, unknown>) =>
  renderToStaticMarkup(
    <Router ssrPath="/profile">
      <UserContext.Provider value={{ user, loading: false, sessionStatus: "authenticated" } as any}>
        <ProfileCompletion />
      </UserContext.Provider>
    </Router>,
  );
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const OWNER = { id: "u1", username: "cook", displayName: "", bio: "", avatar: null };

test("P1 a member who has set everything a member can set sees no checklist", () => {
  assert.equal(render({ ...OWNER, displayName: "A Cook", bio: "I make soup.", avatar: "/uploads/me.png" }), "");
});

test("P2 the photo counts from `avatar`, the field the member's own row has", () => {
  const withPhoto = text(render({ ...OWNER, displayName: "A Cook", avatar: "/uploads/me.png" }));
  assert.match(withPhoto, /67%/, withPhoto);
  assert.doesNotMatch(withPhoto, /Add profile photo Add/, "a member with a photo is not asked for one");
  const withoutPhoto = text(render({ ...OWNER, displayName: "A Cook", bio: "Soup." }));
  assert.match(withoutPhoto, /67%/, withoutPhoto);
  assert.match(withoutPhoto, /Add profile photo Add/);
});

test("P3 it asks for nothing no field holds and no page edits, and promises nothing a profile unlocks", () => {
  const html = text(render(OWNER));
  assert.match(html, /0%/);
  for (const item of ["Add profile photo", "Set display name", "Write a bio"]) assert.ok(html.includes(item), item);
  assert.doesNotMatch(html, /location|website|social link/i);
  assert.doesNotMatch(html, /unlock|full features/i);
  // A short bio is a bio.
  assert.match(text(render({ ...OWNER, displayName: "A", bio: "Hi" })), /67%/);
});
