/**
 * Phase 3C (review follow-up #7): Cook Together sessions and recipe duets are recipe-linked, so they honour CURRENT recipe visibility.
 *
 * Real HTTP, real routers, real SQL on a local PostgreSQL (CS_TEST_PG_URL; skipped otherwise). The session/duet tables come from the
 * project's own migration (server/drizzle/0002_phase2_social_explosion.sql), not hand-written approximations.
 * Leaving a session and deleting your own duet are cleanup, not recipe access, and stay available.
 */
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { PG_URL, connectLocalPg, ddl, makeCaller } from "../test-support/authz-pg-harness";

const SECRET_TITLE = "SECRET-CLUB-DISH";
const SECRET_STEP = "SECRET-STEP";
const PUBLIC_TITLE = "Open Pancakes";

if (!PG_URL) {
  test("cook-together / duet privacy (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const local = await connectLocalPg();
  const schema = await import("../../shared/schema");
  const migration = readFileSync(new URL("../drizzle/0002_phase2_social_explosion.sql", import.meta.url), "utf8");
  const phase2Tables = migration.slice(migration.indexOf('CREATE TABLE IF NOT EXISTS "recipe_duets"'), migration.indexOf("-- SEASONAL EVENTS"));
  await local.query(`
    DROP TABLE IF EXISTS duet_likes, users, recipes, clubs, club_memberships, follows, likes, notifications, recipe_duets, cook_together_sessions, cook_together_participants CASCADE;
    ${ddl(schema.users, "users", ", UNIQUE (username), UNIQUE (email)")};
    ${ddl(schema.recipes, "recipes")};
    ${ddl(schema.clubs, "clubs")};
    ${ddl(schema.clubMemberships, "club_memberships")};
    ${ddl(schema.follows, "follows")};
    -- The REAL likes table, which is post-only: (user_id, post_id). Until 2026-12-04 this fixture built likes(user_id, target_type,
    -- target_id) instead, the shape the duet like routes wrote and production never had, so liking a duet answered 500 in production while
    -- passing here. Duet likes now live in duet_likes (routes/duets/schema.ts), created below by the route's own initializer. This fixture
    -- also used to give recipes a prep_time and description and follows a followed_id, none of which production has, and those three are
    -- why /duets/feed and /cook-together/active and /:sessionId passed here while answering 500 in production. Do not bend a fixture to fit
    -- a route again: the database this suite builds is the claim it makes about production.
    ${ddl(schema.likes, "likes")};
    ${ddl(schema.notifications, "notifications")};
    -- ddl() writes no foreign keys; production's notifications.user_id has this one (0001_phase1_daily_addiction_features.sql), and the
    -- like route's creator notification depends on what it does when the creator has gone (#1586).
    ALTER TABLE notifications ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
    ${phase2Tables}
  `);
  // Production creates duet_likes on the like route's first use; create it now so beforeEach can empty it.
  await (await import("./duets/schema")).duetLikesSchemaInit.ensure();
  const { default: cookRouter } = await import("./cook-together");
  const { default: duetsRouter } = await import("./duets");
  const app = express();
  app.use(express.json());
  app.use("/api/cook-together", cookRouter);
  app.use("/api/duets", duetsRouter);
  const server = app.listen(0);
  test.after(async () => { server.close(); await local.end(); });

  const ids: Record<string, string> = {};
  const recipe: Record<string, string> = {};
  const session: Record<string, string> = {};
  const duet: Record<string, string> = {};
  let club = "";
  const call = makeCaller(() => `http://127.0.0.1:${(server.address() as AddressInfo).port}`, (who) => ids[who]);
  const participants = async (sessionId: string) => Number((await local.query(`SELECT count(*) FROM cook_together_participants WHERE session_id = $1`, [sessionId])).rows[0].count);
  const status = async (sessionId: string) => (await local.query(`SELECT status FROM cook_together_sessions WHERE id = $1`, [sessionId])).rows[0].status;
  // `count` is what a MEMBER is shown: the duet's likesCount as the API lists it (read as the owner, who can see both duets), never the
  // stored recipe_duets.likes_count, which the routes no longer read (#1585).
  const shownCount = async (duetId: string) => {
    const key = Object.keys(duet).find((k) => duet[k] === duetId)!;
    const listed = await call("GET", `/api/duets/recipe/${recipe[key]}`, "owner");
    assert.equal(listed.status, 200);
    return listed.json.duets.find((d: { id: string }) => d.id === duetId).likesCount;
  };
  const likeState = async (duetId: string) => ({
    count: await shownCount(duetId),
    rows: Number((await local.query(`SELECT count(*) FROM duet_likes WHERE duet_id = $1`, [duetId])).rows[0].count),
    notifications: Number((await local.query(`SELECT count(*) FROM notifications`)).rows[0].count),
  });
  const leaks = (text: string) => [SECRET_TITLE, SECRET_STEP].filter((needle) => text.includes(needle));

  test.beforeEach(async () => {
    await local.query(`TRUNCATE duet_likes, users, recipes, clubs, club_memberships, follows, likes, notifications, recipe_duets, cook_together_sessions, cook_together_participants CASCADE`);
    for (const name of ["owner", "member", "outsider", "fan"]) {
      ids[name] = (await local.query(`INSERT INTO users (username, email, display_name, password) VALUES ($1, $2, $1, 'x') RETURNING id`, [name, `${name}@example.com`])).rows[0].id;
    }
    club = (await local.query(`INSERT INTO clubs (creator_id, name, is_public) VALUES ($1, 'secret club', false) RETURNING id`, [ids.owner])).rows[0].id;
    await local.query(`INSERT INTO club_memberships (club_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'member')`, [club, ids.owner, ids.member]);
    recipe.private = (await local.query(`INSERT INTO recipes (title, ingredients, instructions, origin_club_id) VALUES ($1, '["x"]'::jsonb, $2::jsonb, $3) RETURNING id`, [SECRET_TITLE, JSON.stringify([SECRET_STEP]), club])).rows[0].id;
    recipe.public = (await local.query(`INSERT INTO recipes (title, ingredients, instructions) VALUES ($1, '["x"]'::jsonb, '["y"]'::jsonb) RETURNING id`, [PUBLIC_TITLE])).rows[0].id;
    for (const key of ["private", "public"]) {
      session[key] = (await local.query(
        `INSERT INTO cook_together_sessions (recipe_id, host_user_id, title, status, max_participants, is_public, room_code) VALUES ($1, $2, $3, 'scheduled', 2, true, $4) RETURNING id`,
        [recipe[key], ids.owner, `${key} session`, key === "private" ? "PRIVROOM" : "PUBROOM1"],
      )).rows[0].id;
      duet[key] = (await local.query(
        `INSERT INTO recipe_duets (original_recipe_id, original_user_id, duet_user_id, caption) VALUES ($1, $2, $3, $4) RETURNING id`,
        [recipe[key], ids.owner, ids.owner, `${key} duet`],
      )).rows[0].id;
    }
  });

  const join = (as: string, key: string) => call("POST", `/api/cook-together/${session[key]}/join`, as);

  // ------------------------------------------------------------------ Cook Together
  test("unlisted links require sign-in, stay out of discovery and reopen through personal history", async () => {
    const base = "/api/cook-together";
    const created = await call("POST", base + "/create", "owner", {
      title: "Shared supper", recipeId: recipe.public, isPublic: false, maxParticipants: 2,
      scheduledFor: new Date(Date.now() + 86400000).toISOString(),
    });
    assert.equal(created.status, 200);
    const id = created.json.session.id;
    const path = base + "/" + id;
    const missing = await call("GET", base + "/missing");
    assert.equal(missing.status, 404);
    assert.deepEqual(await call("GET", path), missing);
    assert.equal((await call("GET", base + "/" + session.public)).status, 200);
    assert.equal((await call("GET", path, "owner")).json.session.isPublic, false);
    assert.equal((await call("GET", path, "member")).status, 200);
    const hidden = async (listing: string) => {
      for (const who of ["anon", "member", "owner"]) {
        const result = await call("GET", base + "/" + listing, who);
        assert.equal(result.status, 200);
        assert.ok(!result.text.includes(id));
      }
    };
    await hidden("scheduled");
    assert.equal((await call("POST", path + "/join", "member")).status, 200);
    assert.equal(await status(id), "active");
    await hidden("active");
    assert.equal((await call("POST", path + "/join", "fan")).json.error, "Session is full");
    assert.equal((await call("POST", path + "/complete", "member", {})).status, 403);
    assert.equal((await call("POST", path + "/complete", "owner", {})).status, 200);
    assert.equal((await call("POST", path + "/join", "fan")).json.error, "Session already completed");
    const history = base + "/user/me/history";
    assert.deepEqual((await call("GET", history, "fan")).json.sessions, []);
    assert.equal((await call("GET", base + "/user/" + ids.member + "/history", "fan")).status, 403);
    for (const who of ["member", "owner"]) {
      const [entry] = (await call("GET", history, who)).json.sessions;
      assert.equal(entry.id, id);
      assert.equal((await call("GET", base + "/" + entry.id, who)).json.session.status, "completed");
    }
  });

  test("an unlisted link never grants access to the underlying club recipe", async () => {
    await local.query("UPDATE cook_together_sessions SET is_public = false WHERE id = $1", [session.private]);
    const path = "/api/cook-together/" + session.private;
    const missing = await call("GET", "/api/cook-together/missing", "outsider");
    assert.equal(missing.status, 404);
    assert.deepEqual(await call("GET", path, "outsider"), missing);
    assert.deepEqual(await join("outsider", "private"), missing);
    assert.equal(await participants(session.private), 0);
    assert.equal((await call("GET", path, "member")).json.session.recipe.title, SECRET_TITLE);
  });

  test("join: anonymous and outsiders get a non-disclosing 404 and change nothing", async () => {
    const missing = await call("POST", "/api/cook-together/no-such-session/join", "outsider");
    for (const who of ["anon", "outsider"]) {
      const r = await join(who, "private");
      if (who === "anon") { assert.equal(r.status, 401); continue; }
      assert.equal(r.status, 404, who);
      assert.deepEqual(r.json, missing.json);
      assert.deepEqual(leaks(r.text), []);
    }
    assert.equal(await participants(session.private), 0, "no participant slot was consumed");
    assert.equal(await status(session.private), "scheduled", "the session was not started");
  });

  test("join: club members and the owner can join; public-recipe sessions work for everyone", async () => {
    assert.equal((await join("member", "private")).status, 200);
    assert.equal(await status(session.private), "active");
    assert.equal((await join("owner", "private")).status, 200);
    assert.equal(await participants(session.private), 2);
    assert.equal((await join("outsider", "public")).status, 200);
    assert.equal(await status(session.public), "active");
  });

  test("join: a removed member loses the ability to join, and a full private session is not distinguishable from a hidden one", async () => {
    await local.query(`DELETE FROM club_memberships WHERE club_id = $1 AND user_id = $2`, [club, ids.member]);
    const r = await join("member", "private");
    assert.equal(r.status, 404);
    assert.equal(await participants(session.private), 0);
    // Capacity/status messages are only reachable by someone who may see the session.
    await local.query(`UPDATE cook_together_sessions SET status = 'completed' WHERE id = $1`, [session.private]);
    assert.equal((await join("outsider", "private")).status, 404);
    assert.equal((await join("owner", "private")).status, 400);
  });

  test("reads: detail, active and scheduled lists, and history never expose a restricted recipe", async () => {
    await local.query(`UPDATE cook_together_sessions SET status = 'active', started_at = now() WHERE id = $1`, [session.private]);
    await local.query(`UPDATE cook_together_sessions SET scheduled_for = now() + interval '1 day' WHERE id = $1`, [session.public]);
    for (const who of ["anon", "outsider"]) {
      const detail = await call("GET", `/api/cook-together/${session.private}`, who);
      assert.equal(detail.status, 404, who);
      for (const path of ["/api/cook-together/active", "/api/cook-together/scheduled"]) {
        const r = await call("GET", path, who);
        assert.equal(r.status, 200, `${who} ${path}`);
        assert.deepEqual(leaks(r.text), [], `${who} ${path}`);
      }
    }
    assert.ok((await call("GET", "/api/cook-together/scheduled", "outsider")).text.includes(PUBLIC_TITLE));
    const memberDetail = await call("GET", `/api/cook-together/${session.private}`, "member");
    assert.equal(memberDetail.status, 200);
    assert.ok(memberDetail.text.includes(SECRET_TITLE));
    assert.ok((await call("GET", "/api/cook-together/active", "member")).text.includes(SECRET_TITLE));
    // History: a former member who joined earlier no longer gets the restricted recipe back.
    await join("member", "private");
    assert.ok((await call("GET", "/api/cook-together/user/me/history", "member")).text.includes(SECRET_TITLE));
    await local.query(`DELETE FROM club_memberships WHERE club_id = $1 AND user_id = $2`, [club, ids.member]);
    assert.deepEqual(leaks((await call("GET", "/api/cook-together/user/me/history", "member")).text), []);
  });

  test("cleanup actions stay available: a removed member can still leave a session", async () => {
    await join("member", "private");
    await local.query(`DELETE FROM club_memberships WHERE club_id = $1 AND user_id = $2`, [club, ids.member]);
    assert.equal((await call("POST", `/api/cook-together/${session.private}/leave`, "member")).status, 200);
    assert.equal((await local.query(`SELECT left_at FROM cook_together_participants WHERE session_id = $1`, [session.private])).rows[0].left_at !== null, true);
  });

  test("a member who left an active session can rejoin it, reusing their participant row", async () => {
    assert.equal((await join("member", "public")).status, 200);
    assert.equal((await call("POST", `/api/cook-together/${session.public}/leave`, "member")).status, 200);
    const rejoin = await join("member", "public");
    assert.equal(rejoin.status, 200);
    const rows = (await local.query(`SELECT left_at FROM cook_together_participants WHERE session_id = $1 AND user_id = $2`, [session.public, ids.member])).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].left_at, null);
    assert.equal((await join("member", "public")).json.message, "Already in session");
  });

  // ------------------------------------------------------------------ Duets
  const like = (as: string, key: string) => call("POST", `/api/duets/${duet[key]}/like`, as);

  test("like and unlike: outsiders get a plain 404 and no counter, row or notification changes", async () => {
    const before = await likeState(duet.private);
    const missing = await call("POST", "/api/duets/no-such-duet/like", "outsider");
    assert.equal(missing.status, 404);
    const r = await like("outsider", "private");
    assert.equal(r.status, 404);
    assert.deepEqual(r.json, missing.json);
    assert.deepEqual(leaks(r.text), []);
    assert.deepEqual(await likeState(duet.private), before);
    // Unlike path: an outsider who somehow holds a like row cannot toggle it either.
    await local.query(`INSERT INTO duet_likes (user_id, duet_id) VALUES ($1, $2)`, [ids.outsider, duet.private]);
    const stuck = await likeState(duet.private);
    assert.equal((await like("outsider", "private")).status, 404);
    assert.deepEqual(await likeState(duet.private), stuck);
    assert.equal((await call("POST", `/api/duets/${duet.private}/like`, "anon")).status, 401);
  });

  test("like and unlike: authorized members and owners keep normal behaviour, including the creator notification", async () => {
    const liked = await like("member", "private");
    assert.equal(liked.status, 200);
    assert.equal(liked.json.liked, true);
    let s = await likeState(duet.private);
    assert.deepEqual({ count: s.count, rows: s.rows, notifications: s.notifications }, { count: 1, rows: 1, notifications: 1 });
    const unliked = await like("member", "private");
    assert.equal(unliked.json.liked, false);
    s = await likeState(duet.private);
    assert.deepEqual({ count: s.count, rows: s.rows }, { count: 0, rows: 0 });
    // The creator liking their own duet creates no notification.
    await like("owner", "private");
    assert.equal((await likeState(duet.private)).notifications, 1);
  });

  test("like and unlike: a revoked member cannot interact with the restricted duet any more", async () => {
    await like("member", "private");
    await local.query(`DELETE FROM club_memberships WHERE club_id = $1 AND user_id = $2`, [club, ids.member]);
    const held = await likeState(duet.private);
    assert.equal((await like("member", "private")).status, 404, "cannot unlike");
    assert.deepEqual(await likeState(duet.private), held);
  });

  test("public-recipe duets: anyone can like and unlike", async () => {
    assert.equal((await like("outsider", "public")).json.liked, true);
    assert.equal((await like("outsider", "public")).json.liked, false);
    assert.equal((await likeState(duet.public)).count, 0);
  });

  test("the count shown is the number of like rows: the stored column is not read, and a member's likes go when the member does", async () => {
    await local.query(`UPDATE recipe_duets SET likes_count = 7 WHERE id = $1`, [duet.public]);
    assert.equal(await shownCount(duet.public), 0, "a stale stored likes_count must not reach members");
    const first = await like("outsider", "public");
    assert.deepEqual(first.json, { liked: true, likesCount: 1 });
    assert.deepEqual((await like("fan", "public")).json, { liked: true, likesCount: 2 });
    assert.deepEqual((await likeState(duet.public)).rows, 2);
    await local.query(`DELETE FROM users WHERE id = $1`, [ids.fan]);
    // Read the count straight after the cascade, before any further toggle could repair it (Codex, #1585).
    const { count, rows } = await likeState(duet.public);
    assert.deepEqual({ count, rows }, { count: 1, rows: 1 }, "the cascade removed the like row AND the counter followed it");
    assert.deepEqual((await like("outsider", "public")).json, { liked: false, likesCount: 0 });
  });

  test("a like that reaches the insert after the duet's deletion began answers 404, not 500", async () => {
    // Deterministic form of the race the concurrency test below found by chance on the merged code: hold the duet's deletion open, so the
    // like passes the visibility check (the delete is not committed) and then waits on the foreign key; commit, and the insert fails.
    const deleter = await local.connect();
    try {
      await deleter.query("BEGIN");
      await deleter.query(`DELETE FROM recipe_duets WHERE id = $1`, [duet.public]);
      const pending = like("outsider", "public");
      await new Promise((resolve) => setTimeout(resolve, 400));
      await deleter.query("COMMIT");
      const r = await pending;
      assert.equal(r.status, 404, `like racing the duet's deletion: ${r.status} ${r.text}`);
    } finally {
      deleter.release();
    }
  });

  test("a like whose duet creator's account goes just before the notification is written still answers 200 (Codex, #1586)", async () => {
    // The window sits between two statements inside the route, so it is opened from inside the database: a test-only trigger deletes the
    // creator as the notification row is inserted, which is exactly the state a concurrent account deletion leaves at that statement.
    // The like was saved before the notification, so 200 is the truthful answer whatever happens to the notification.
    await local.query(`UPDATE recipe_duets SET duet_user_id = $1 WHERE id = $2`, [ids.fan, duet.public]);
    await local.query(`CREATE OR REPLACE FUNCTION test_vanish_recipient() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN DELETE FROM users WHERE id = NEW.user_id; RETURN NEW; END $$`);
    await local.query(`CREATE TRIGGER test_vanish_recipient BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION test_vanish_recipient()`);
    try {
      const r = await like("outsider", "public");
      assert.equal(r.status, 200, `${r.status} ${r.text}`);
      assert.equal(r.json.liked, true);
      // The witness that the foreign key refused the row: the trigger's DELETE was rolled back with the refused INSERT (one statement),
      // so the creator still exists, and the notification that would otherwise be there is not.
      assert.equal(Number((await local.query(`SELECT count(*) FROM notifications WHERE user_id = $1`, [ids.fan])).rows[0].count), 0, "the notification was refused");
    } finally {
      await local.query(`DROP TRIGGER IF EXISTS test_vanish_recipient ON notifications; DROP FUNCTION IF EXISTS test_vanish_recipient()`);
    }
  });

  test("concurrent likes, unlikes, a member's deletion and the duet's deletion all complete, and the count equals the rows (Codex, #1585)", async () => {
    const crowd: string[] = [];
    for (let i = 0; i < 24; i += 1) {
      const name = `crowd${i}`;
      ids[name] = (await local.query(`INSERT INTO users (username, email, display_name, password) VALUES ($1, $2, $1, 'x') RETURNING id`, [name, `${name}@example.com`])).rows[0].id;
      crowd.push(name);
    }
    const answers = await Promise.all(crowd.map((name) => like(name, "public")));
    assert.deepEqual(answers.map((r) => r.status), crowd.map(() => 200));
    const { count, rows } = await likeState(duet.public);
    assert.deepEqual({ count, rows }, { count: 24, rows: 24 });
    await Promise.all(crowd.slice(0, 10).map((name) => like(name, "public")));
    const after = await likeState(duet.public);
    assert.deepEqual({ count: after.count, rows: after.rows }, { count: 14, rows: 14 });
    // The orderings Codex showed deadlocking a counter-maintaining design: unlikes racing member deletions that cascade through the same
    // duets, and an unlike racing the duet's own deletion. Every one must complete; none may abort.
    for (const name of crowd.slice(10)) await like(name, "private").catch(() => undefined); // not club members: 404, no row
    await local.query(`INSERT INTO club_memberships (club_id, user_id, role) SELECT $1, id, 'member' FROM users WHERE username LIKE 'crowd%'`, [club]);
    await Promise.all(crowd.slice(10).map((name) => like(name, "private")));
    await Promise.all([
      ...crowd.slice(10, 14).map((name) => local.query(`DELETE FROM users WHERE id = $1`, [ids[name]])),
      ...crowd.slice(14, 18).map((name) => like(name, "public")),
      ...crowd.slice(18, 22).map((name) => like(name, "private")),
    ].map((p) => Promise.resolve(p).then((r: any) => assert.ok(!r?.status || r.status === 200, `status ${r?.status}`))));
    const [left] = (await local.query(`SELECT count(*)::int AS n FROM duet_likes WHERE duet_id = $1`, [duet.public])).rows;
    assert.equal(await shownCount(duet.public), left.n);
    await local.query(`UPDATE recipe_duets SET duet_user_id = $1 WHERE id = $2`, [ids.crowd22, duet.private]);
    const [unlike, removed] = await Promise.all([like("crowd23", "private"), call("DELETE", `/api/duets/${duet.private}`, "crowd22")]);
    assert.ok([200, 404].includes(unlike.status), `unlike racing the duet's deletion: ${unlike.status}`);
    assert.equal(removed.status, 200);
    assert.equal(Number((await local.query(`SELECT count(*) FROM duet_likes WHERE duet_id = $1`, [duet.private])).rows[0].count), 0);
  });

  test("duet reads: lists by recipe, user, feed and trending hide restricted recipes from people who cannot read them", async () => {
    await local.query(`INSERT INTO follows (follower_id, following_id) VALUES ($1, $2)`, [ids.fan, ids.owner]);
    for (const who of ["anon", "outsider", "fan"]) {
      const byRecipe = await call("GET", `/api/duets/recipe/${recipe.private}`, who);
      assert.equal(byRecipe.status, 200);
      assert.deepEqual(byRecipe.json.duets, [], who);
      for (const path of [`/api/duets/user/${ids.owner}`, "/api/duets/trending", ...(who === "fan" ? ["/api/duets/feed"] : [])]) {
        const r = await call("GET", path, who);
        assert.equal(r.status, 200, `${who} ${path}`);
        assert.deepEqual(leaks(r.text), [], `${who} ${path}`);
        assert.ok(r.text.includes(PUBLIC_TITLE), `${who} ${path}: public duets stay`);
      }
    }
    assert.equal((await call("GET", `/api/duets/recipe/${recipe.private}`, "member")).json.duets.length, 1);
    assert.ok((await call("GET", `/api/duets/user/${ids.owner}`, "member")).text.includes(SECRET_TITLE));
  });

  test("deleting your own duet is cleanup and does not need recipe access", async () => {
    await local.query(`UPDATE recipe_duets SET duet_user_id = $1 WHERE id = $2`, [ids.member, duet.private]);
    await local.query(`DELETE FROM club_memberships WHERE club_id = $1 AND user_id = $2`, [club, ids.member]);
    assert.equal((await call("DELETE", `/api/duets/${duet.private}`, "member")).status, 200);
  });
}
