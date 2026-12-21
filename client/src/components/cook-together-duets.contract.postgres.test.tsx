/**
 * The cook-together and duets pages render what their APIs actually answer.
 *
 * Until 2026-12-04 they could not. The routes answered raw rows (`room_code`, `max_participants`, and flat aliases such as
 * `"host.displayName"`), while CookTogether.tsx reads `session.roomCode` and `session.host.displayName[0]`, and RecipeDuets.tsx reads
 * `duet.duetUser.displayName[0]`. `session.host` was undefined, so the first session or duet on the page threw while rendering.
 * /api/cook-together/scheduled answered 200 in that shape all along; /active and /:sessionId 500'd instead (#1580), which hid it.
 *
 * So this suite does not trust a hand-written fixture of the response. It calls the REAL routers over HTTP against the REAL schema
 * (the drizzle-kit push template plus 0002's historical SQL, as production has), seeds the react-query cache with exactly the bodies
 * that came back, and renders the real components with the server renderer.
 */
import "../../../server/test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import React from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import express from "express";
import pg from "pg";
import { testAuthHeader } from "../../../server/test-support/auth-test-env";

(globalThis as any).React ??= React;
(globalThis as any).window ??= { location: { search: "", pathname: "/", href: "http://localhost/" } };
(globalThis as any).location ??= (globalThis as any).window.location; // the router reads the bare global

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("cook-together/duets contract (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneSchemaDatabase } = await import("../../../server/test-support/schema-template-database");
  const scratch = await cloneSchemaDatabase(PG_URL, "ct_contract");
  const local = new pg.Pool({ ...scratch.config, max: 4 });
  local.on("error", () => undefined);
  await local.query(await readFile(new URL("../../../server/drizzle/0002_phase2_social_explosion.sql", import.meta.url), "utf8"));
  await local.query(`CREATE TABLE IF NOT EXISTS account_status (user_id varchar PRIMARY KEY, status text NOT NULL, reason text, changed_by varchar, changed_at timestamptz NOT NULL DEFAULT now())`);

  process.env.DATABASE_URL ||= "postgres://u:p@ct-contract.invalid/none";
  const { pool } = await import("../../../server/db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));

  const { default: cookRouter } = await import("../../../server/routes/cook-together");
  const { default: duetsRouter } = await import("../../../server/routes/duets");
  const app = express();
  app.use(express.json());
  app.use("/api/cook-together", cookRouter);
  app.use("/api/duets", duetsRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));

  const { UserContext } = await import("@/contexts/UserContext");
  const { CookTogetherList, SessionRoom } = await import("./CookTogether");
  const { RecipeDuets } = await import("./RecipeDuets");

  const ids: Record<string, string> = {};
  const f: Record<string, string> = {};
  test.before(async () => {
    for (const [name, display] of [["host", "Host Display"], ["other", "Other Display"], ["guest", "Guest Display"]] as const) {
      ids[name] = (await local.query(`INSERT INTO users (username, email, display_name, password) VALUES ($1::text, $1::text || '@example.test', $2, 'x') RETURNING id`, [name, display])).rows[0].id;
    }
    f.recipe = (await local.query(`INSERT INTO recipes (title, ingredients, instructions, image_url, cook_time) VALUES ('Contract Soup', '["x"]'::jsonb, '["y"]'::jsonb, '/uploads/recipes/soup.jpg', 25) RETURNING id`)).rows[0].id;
    f.active = (await local.query(
      `INSERT INTO cook_together_sessions (recipe_id, host_user_id, title, status, started_at, max_participants, is_public, room_code) VALUES ($1, $2, 'Live Session', 'active', now(), 6, true, 'LIVE0001') RETURNING id`,
      [f.recipe, ids.host])).rows[0].id;
    f.scheduled = (await local.query(
      `INSERT INTO cook_together_sessions (recipe_id, host_user_id, title, status, scheduled_for, max_participants, is_public, room_code) VALUES ($1, $2, 'Later Session', 'scheduled', now() + interval '1 day', 4, true, 'LATER001') RETURNING id`,
      [f.recipe, ids.other])).rows[0].id;
    await local.query(`INSERT INTO cook_together_participants (session_id, user_id) VALUES ($1, $2), ($1, $3)`, [f.active, ids.host, ids.guest]);
    for (const who of ["host", "other"]) {
      await local.query(`INSERT INTO recipe_duets (original_recipe_id, original_user_id, duet_user_id, caption) VALUES ($1, $2, $3, $4)`, [f.recipe, ids.host, ids[who], `duet by ${who}`]);
    }
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  async function get(path: string) {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { headers: testAuthHeader(ids.guest) });
    assert.equal(res.status, 200, `${path} answered ${res.status}`);
    return res.json();
  }

  function render(seed: [unknown[], unknown][], element: React.ReactElement, viewer: string | null = ids.guest) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    for (const [key, data] of seed) client.setQueryData(key, data);
    // The server renderer separates adjacent text nodes with <!-- -->, so "{n}/{max}" arrives as "2<!-- -->/<!-- -->6".
    return renderToString(
      React.createElement(QueryClientProvider, { client },
        React.createElement(UserContext.Provider, { value: { user: viewer ? { id: viewer } : null, loading: false, sessionStatus: "ready" } as any }, element)),
    ).replace(/<!-- -->/g, "");
  }

  test("K1 the cook-together list renders the live and scheduled sessions the API returns", async () => {
    const active = await get("/api/cook-together/active");
    const scheduled = await get("/api/cook-together/scheduled");
    assert.equal(active.sessions.length, 1);
    assert.equal(scheduled.sessions.length, 1);
    const html = render([[["/api/cook-together/active"], active], [["/api/cook-together/scheduled"], scheduled]], React.createElement(CookTogetherList));
    for (const expected of ["Live Session", "Later Session", "LIVE0001", "LATER001", "Host Display", "Other Display", "2/6", "/uploads/recipes/soup.jpg"]) {
      assert.ok(html.includes(expected), `the rendered list does not show ${expected}`);
    }
  });

  test("K2 a session room renders its session and participants from GET /api/cook-together/:id", async () => {
    const detail = await get(`/api/cook-together/${f.active}`);
    const html = render([[["/api/cook-together", f.active, ids.guest], detail]], React.createElement(SessionRoom, { sessionId: f.active }));
    for (const expected of ["Live Session", "LIVE0001", "Contract Soup", "Guest Display", "2/6"]) {
      assert.ok(html.includes(expected), `the rendered room does not show ${expected}`);
    }
  });

  test("the host gets the unlisted UUID link and a member can join and reopen the room", async () => {
    const { id } = (await local.query(
      `INSERT INTO cook_together_sessions (recipe_id, host_user_id, title, status, max_participants, is_public, room_code)
       VALUES ($1, $2, 'Shared Soup', 'active', 6, false, 'HIDDEN01') RETURNING id`, [f.recipe, ids.host])).rows[0];
    await local.query("INSERT INTO cook_together_participants (session_id, user_id) VALUES ($1, $2)", [id, ids.host]);
    const path = `/api/cook-together/${id}`;
    const detail = await get(path);
    const room = React.createElement(SessionRoom, { sessionId: id });
    const signedOut = render([[["/api/cook-together", id, undefined], null]], room, null);
    const login = signedOut.match(/href="(\/login\?next=[^"]+)"/)?.[1];
    assert.ok(login);
    const { authEntryDestination } = await import("@/lib/auth-entry");
    assert.equal(authEntryDestination(new URL(login, "http://localhost").search), `/cook-together/${id}`);
    assert.doesNotMatch(signedOut, /Shared Soup|HIDDEN01/);
    const show = (viewer: string) => render([[["/api/cook-together", id, viewer], detail]], room, viewer);
    assert.ok(show(ids.host).includes(`http://localhost/cook-together/${id}`));
    assert.match(show(ids.host), /Copy link/);
    assert.doesNotMatch(show(ids.guest), /Copy link/);
    assert.match(show(ids.guest), /Join Session/);
    const joined = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}/join`, {
      method: "POST", headers: testAuthHeader(ids.guest),
    });
    assert.equal(joined.status, 200);
    const history = "/api/cook-together/user/me/history";
    const html = render([
      [["/api/cook-together/active"], await get("/api/cook-together/active")],
      [["/api/cook-together/scheduled"], await get("/api/cook-together/scheduled")],
      [[history, ids.guest], await get(history)],
    ], React.createElement(CookTogetherList));
    assert.ok(html.includes(`href="/cook-together/${id}"`));
    assert.match(html, /Shared Soup · active · Unlisted/);
  });

  test("K3 a recipe's duets render from GET /api/duets/recipe/:id by two members", async () => {
    const body = await get(`/api/duets/recipe/${f.recipe}`);
    assert.equal(body.duets.length, 2);
    const html = render([[["/api/duets/recipe", f.recipe], body]], React.createElement(RecipeDuets, { recipeId: f.recipe }));
    for (const expected of ["duet by host", "duet by other", "Host Display", "Other Display"]) {
      assert.ok(html.includes(expected), `the rendered duets do not show ${expected}`);
    }
  });

  test("K4 the other duet lists answer the same shape", async () => {
    for (const path of [`/api/duets/user/${ids.host}`, "/api/duets/trending"]) {
      const { duets } = await get(path);
      assert.ok(duets.length > 0, `${path} returned nothing, so this proves nothing`);
      for (const duet of duets) {
        assert.equal(typeof duet.duetUser?.displayName, "string", `${path}: duetUser.displayName`);
        assert.equal(typeof duet.createdAt, "string", `${path}: createdAt`);
        assert.equal(typeof duet.likesCount, "number", `${path}: likesCount`);
      }
    }
  });
}
