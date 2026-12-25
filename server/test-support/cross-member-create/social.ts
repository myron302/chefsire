/**
 * Cross-member POST cases: social -- clubs and club challenges, recipe duets, cook-together sessions, seasonal events and daily quests
 * and bites (competitions are in notSwept, with why). See server/routes/cross-member-create.postgres.test.ts for what each case proves.
 *
 * Privacy for most of this area hangs off a PRIVATE CLUB: a club-created recipe (recipes.origin_club_id) is visible only to the club's
 * creator and members while the club is private (lib/recipe-visibility.ts), and so is a club's challenge (lib/club-visibility.ts). A duet of
 * such a recipe and a cook-together session on it inherit that. So the usual private parent here is a club the attacker is not in.
 */
import { randomUUID } from "node:crypto";
import type { CaseModule } from "../cross-member-write/types";

const OPEN_COMPETITIONS_SCHEMA = "OPEN SCHEMA QUESTION: server/db/competitions.ts (creator_id, is_private, competition_participants) is never pushed, and "
  + "the production-shaped database's competitions comes from 0002 (created_by, no creator_id; no competition_participants), so every competition "
  + "handler answers 500 on its first SELECT, for the owner as for anyone (same as GET /api/competitions/:id in param-get-sweep-member). The guards "
  + "(canViewCompetition, then creatorId) are unit-tested in competitions-private-visibility.test.ts / competitions-actor-identity.test.ts; one "
  + "read-only query of production settles which table is real";

const mod: CaseModule = {
  name: "social",
  cases: (ctx) => {
    const { U, local, insert, rows, other } = ctx;
    const tag = () => randomUUID().slice(0, 8);
    const day = 86400_000;
    /** A PRIVATE club created by `by`, with the given members (the creator gets the owner role). */
    const privateClub = async (by: string, members: string[] = []) => {
      const club = await insert("clubs", { creator_id: by, name: `Club ${tag()}`, is_public: false });
      await insert("club_memberships", { club_id: club.id, user_id: by, role: "owner" });
      for (const m of members) await insert("club_memberships", { club_id: club.id, user_id: m, role: "member" });
      return club.id as string;
    };
    const recipe = async (values: Record<string, unknown> = {}) => (await insert("recipes", { title: `Recipe ${tag()}`, ingredients: JSON.stringify(["egg"]), instructions: JSON.stringify(["cook"]), ...values })).id as string;
    const clubProbe = (clubId: string) => rows(`SELECT c.*, (SELECT json_agg(p ORDER BY p.id) FROM club_posts p WHERE p.club_id = c.id) AS posts,
      (SELECT json_agg(m ORDER BY m.id) FROM club_memberships m WHERE m.club_id = c.id) AS members FROM clubs c WHERE c.id = $1`, clubId);
    const challengeProbe = (id: string) => rows(`SELECT ch.*, (SELECT json_agg(p ORDER BY p.id) FROM challenge_progress p WHERE p.challenge_id = ch.id) AS progress,
      (SELECT json_agg(b ORDER BY b.id) FROM user_badges b WHERE b.user_id IN (SELECT user_id FROM challenge_progress WHERE challenge_id = ch.id)) AS badges
      FROM challenges ch WHERE ch.id = $1`, id);
    // duet_likes is created by the app on first use (routes/duets/schema.ts); to_regclass keeps the probe valid before that.
    const duetProbe = (id: string) => async () => {
      const likes = (await local.query(`SELECT to_regclass('public.duet_likes') IS NOT NULL AS ok`)).rows[0].ok
        ? (await local.query(`SELECT user_id, duet_id FROM duet_likes WHERE duet_id = $1 ORDER BY user_id`, [id])).rows : [];
      const duet = (await local.query(`SELECT * FROM recipe_duets WHERE id = $1`, [id])).rows;
      const notes = (await local.query(`SELECT user_id, type, title FROM notifications WHERE link_url LIKE '%' || $1 || '%' OR metadata::text LIKE '%' || $1 || '%' ORDER BY id`, [id])).rows;
      return JSON.stringify({ duet, likes, notes });
    };
    const sessionProbe = (id: string) => rows(`SELECT s.*, (SELECT json_agg(p ORDER BY p.id) FROM cook_together_participants p WHERE p.session_id = s.id) AS participants
      FROM cook_together_sessions s WHERE s.id = $1`, id);
    const session = async (host: string, recipeId: string, values: Record<string, unknown> = {}) =>
      (await insert("cook_together_sessions", { host_user_id: host, recipe_id: recipeId, title: `Session ${tag()}`, status: "active", is_public: true, started_at: new Date(), ...values })).id as string;
    /** A live seasonal event (events are global: seasonal_events has no owner and no private flag). */
    const event = async () => (await insert("seasonal_events", {
      slug: `xc-${tag()}`, title: "Fixture event", description: "x", event_type: "challenge", is_active: true,
      start_date: new Date(Date.now() - day), end_date: new Date(Date.now() + day),
    })).id as string;
    const eventProbe = (eventId: string, userId: string) => rows(`SELECT ep.*, (SELECT json_agg(l ORDER BY l.id) FROM event_leaderboard l WHERE l.event_id = ep.event_id) AS leaderboard,
      (SELECT json_agg(s ORDER BY s.id) FROM user_drink_stats s WHERE s.user_id = ep.user_id) AS stats
      FROM event_participants ep WHERE ep.event_id = $1 AND ep.user_id = $2`, eventId, userId);

    return {
      // ---------------------------------------------------------------- clubs: leave removes only the CALLER's membership
      "POST /api/clubs/:id/leave": { seed: async () => {
        const club = await privateClub(U.creator, [U.owner, U.customer]);
        const theirs = await privateClub(U.other);
        return { url: `/api/clubs/${club}/leave`, body: {},
          probe: rows(`SELECT * FROM club_memberships WHERE club_id = $1 AND user_id = $2`, club, U.owner), attempts: other(404, [
            { as: "other", body: { userId: U.owner, user_id: U.owner }, status: 404, why: "the owner's id in the body is not read: leave acts on the caller's membership only" },
            { as: "other", url: `/api/clubs/${theirs}/leave`, body: { userId: U.owner }, status: 400, why: "the attacker's own club (where they are the owner role) with the owner's id in the body: still the caller's own membership, refused because a club owner cannot leave" },
            { as: "customer", status: 200, touches: ["club_memberships"], why: "a FELLOW member's leave succeeds and removes the customer's OWN membership row -- never the owner's (the probe)",
              holds: { relation: "a fellow member of the private club", get: `/api/clubs/${club}` } },
          ]) };
      } },

      // ---------------------------------------------------------------- clubs: only a member may post (private club; a public club also needs membership)
      "POST /api/clubs/:id/posts": { seed: async () => {
        const club = await privateClub(U.creator, [U.owner]);
        return { url: `/api/clubs/${club}/posts`, body: { content: `club post ${tag()}` }, probe: clubProbe(club), attempts: other(403, [
          { as: "other", body: { content: "x", userId: U.owner, user_id: U.owner }, status: 403, why: "the owner's (a member's) id in the body is not membership" },
          { as: "customer", body: { postType: "recipe", recipe: { title: "x", ingredients: ["a"], instructions: ["b"] } }, status: 403, why: "the recipe template (which also creates a recipe for the club) is refused at the same membership check", holds: "none" },
        ]) };
      } },

      // ---------------------------------------------------------------- club challenges: a private club's challenge is the members'
      "POST /api/clubs/challenges/:id/join": { seed: async () => {
        const club = await privateClub(U.creator, [U.owner]);
        const ch = await insert("challenges", { club_id: club, name: "Fixture challenge", goal: "cook", requirements: JSON.stringify([{ target: 5 }]), start_date: new Date(Date.now() - day), end_date: new Date(Date.now() + day) });
        return { url: `/api/clubs/challenges/${ch.id}/join`, body: {}, probe: challengeProbe(ch.id), attempts: other(404, [
          { as: "customer", body: { userId: U.owner }, status: 404, why: "a non-member, with a member's id in the body: the same 404 as a missing challenge (a public club's challenge is joinable by anyone)", holds: "none" },
        ]) };
      } },
      "POST /api/clubs/challenges/:id/progress": { seed: async () => {
        const club = await privateClub(U.creator, [U.owner]);
        const ch = await insert("challenges", { club_id: club, name: "Fixture challenge", goal: "cook", requirements: JSON.stringify([{ target: 5 }]), start_date: new Date(Date.now() - day), end_date: new Date(Date.now() + day) });
        await insert("challenge_progress", { challenge_id: ch.id, user_id: U.owner, current_progress: 0, completed_steps: JSON.stringify([]) });
        // The attacker joined while they were a member and has since been removed: their own stale progress row is still there.
        await insert("challenge_progress", { challenge_id: ch.id, user_id: U.other, current_progress: 0, completed_steps: JSON.stringify([]) });
        return { url: `/api/clubs/challenges/${ch.id}/progress`, body: { step: "cooked it" }, probe: challengeProbe(ch.id), attempts: other(404, [
          { as: "other", body: { step: "x", userId: U.owner }, status: 404, why: "a removed member with a progress row of their own, and the owner's id in the body: club access is re-checked on every write" },
          { as: "customer", status: 404, why: "never a member, no progress row", holds: "none" },
        ]) };
      } },

      // ---------------------------------------------------------------- duets: a like needs the duet's recipe to be readable
      "POST /api/duets/:duetId/like": { seed: async () => {
        const club = await privateClub(U.owner);
        const r = await recipe({ origin_club_id: club });
        const d = await insert("recipe_duets", { original_recipe_id: r, original_user_id: U.owner, duet_user_id: U.owner, caption: "x", is_public: true });
        return { url: `/api/duets/${d.id}/like`, body: {}, probe: duetProbe(d.id), attempts: other(404, [
          { as: "customer", body: { userId: U.owner }, status: 404, why: "a duet of a recipe private to a club the caller is not in (a duet of an ordinary recipe is likeable by anyone)", holds: "none" },
        ]) };
      } },
      "POST /api/duets/:duetId/like #unlisted duet": { seed: async () => {
        // is_public = false: no duet list shows it to anyone (duets.ts filters rd.is_public = true everywhere), so only its author may act on it.
        const d = await insert("recipe_duets", { original_recipe_id: await recipe(), original_user_id: U.creator, duet_user_id: U.owner, caption: "x", is_public: false });
        return { url: `/api/duets/${d.id}/like`, body: {}, probe: duetProbe(d.id), attempts: other(404, [
          { as: "creator", status: 404, why: "the ORIGINAL recipe's author does not see someone's unlisted duet of it either",
            holds: { relation: "the duet's original author (original_user_id)", unproved: "duets.ts has no per-duet GET, and every duet list (/recipe/:recipeId, /user/:userId, /feed, /trending) filters is_public = true for every viewer, the original author included, so no status can show the relation; original_user_id is inserted directly above" } },
        ]) };
      } },

      // ---------------------------------------------------------------- bites: a private account's bite is likeable only by its approved followers
      "POST /api/bites/:id/like": { seed: async () => {
        // A fresh private author, so no shared fixture user changes privacy. The owner is its approved follower, the entitled party: their
        // like notifies the author. Until 2026-12-11 every bite was listed to everyone and any member's like notified (bites-account-privacy).
        const author = (await insert("users", { id: `xc-bite-${tag()}`, username: `xc-bite-${tag()}`, email: `xc-bite-${tag()}@test.invalid`, is_private: true })).id as string;
        await insert("follows", { follower_id: U.owner, following_id: author });
        const b = await insert("stories", { user_id: author, image_url: "https://example.invalid/bite.jpg", media_type: "image", expires_at: new Date(Date.now() + day) });
        const probe = rows(`SELECT s.*, (SELECT json_agg(n ORDER BY n.id) FROM notifications n WHERE n.user_id = s.user_id) AS notes FROM stories s WHERE s.id = $1`, b.id);
        return { url: `/api/bites/${b.id}/like`, body: {}, probe, attempts: other(404, [
          { as: "customer", body: { userId: U.owner }, status: 404, why: "naming the follower in the body lends nothing; the liker is the session", holds: "none" },
        ]) };
      } },

      // ---------------------------------------------------------------- cook-together
      "POST /api/cook-together/:sessionId/join": { seed: async () => {
        // A session on a recipe private to a club: only the club's members may join. (A session on an ordinary recipe is joinable by
        // anyone who has its id, is_public or not: is_public only lists it, and GET /api/cook-together/:sessionId shows either.)
        const club = await privateClub(U.creator, [U.owner]);
        const s = await session(U.creator, await recipe({ origin_club_id: club }));
        await insert("cook_together_participants", { session_id: s, user_id: U.creator });
        return { url: `/api/cook-together/${s}/join`, body: {}, probe: sessionProbe(s), attempts: other(404, [
          { as: "customer", body: { userId: U.owner }, status: 404, why: "a member's id in the body is not membership", holds: "none" },
        ]) };
      } },
      "POST /api/cook-together/:sessionId/leave": { seed: async () => {
        const s = await session(U.creator, await recipe());
        await insert("cook_together_participants", { session_id: s, user_id: U.owner });
        return { url: `/api/cook-together/${s}/leave`, body: {}, probe: sessionProbe(s), attempts: [
          { as: "other", status: 200, why: "the handler answers success to anyone: its UPDATE is scoped to the caller's own participant row, and a non-participant has none, so nothing changes" },
          { as: "other", body: { userId: U.owner, user_id: U.owner }, status: 200, why: "the owner's id in the body is not read; still nothing changes" },
        ] };
      } },
      "POST /api/cook-together/:sessionId/rate": { seed: async () => {
        const s = await session(U.creator, await recipe(), { status: "completed", ended_at: new Date() });
        await insert("cook_together_participants", { session_id: s, user_id: U.owner, completed: true, left_at: new Date() });
        return { url: `/api/cook-together/${s}/rate`, body: { rating: 2, feedback: `rated ${tag()}` }, probe: sessionProbe(s), attempts: [
          { as: "other", status: 404, why: "not a participant: the UPDATE is scoped to the caller's own participant row, and since 2026-12-11 matching none is a 404, not a false success" },
          { as: "other", body: { rating: 1, userId: U.owner }, status: 404, why: "the owner's id in the body is stripped by the schema; still not a participant" },
          { as: "creator", status: 404, why: "the HOST, who has no participant row here, cannot rate on a participant's behalf either",
            holds: { relation: "the session's host", unproved: "the session's recipe is an ordinary one, so GET /api/cook-together/:sessionId answers any member 200 (it is gated only on the recipe's visibility), and /user/:userId/history is the caller's own; no GET is host-only. host_user_id is inserted directly above" } },
        ] };
      } },
      "POST /api/cook-together/:sessionId/complete": { seed: async () => {
        const s = await session(U.owner, await recipe());
        await insert("cook_together_participants", { session_id: s, user_id: U.owner });
        await insert("cook_together_participants", { session_id: s, user_id: U.customer });
        return { url: `/api/cook-together/${s}/complete`, body: { recordingUrl: "/uploads/fixture-recording.mp4" }, probe: sessionProbe(s), attempts: other(403, [
          { as: "customer", status: 403, why: "a participant is not the host",
            holds: { relation: "a participant of the session", unproved: "the session's recipe is an ordinary one, so GET /api/cook-together/:sessionId answers any member 200 (participants are listed in the body, not gated), and /user/:userId/history is resolveSelfUserId-scoped to the caller, so it answers everyone 200 about themselves; the participant row is inserted directly above" } },
          { as: "other", body: { recordingUrl: "/uploads/fixture-recording.mp4", userId: U.owner, hostUserId: U.owner }, status: 403, why: "the host's id in the body is not read" },
        ]) };
      } },

      // ---------------------------------------------------------------- seasonal events: each member's participation is their own
      "POST /api/events/:eventId/progress": { seed: async () => {
        const e = await event();
        await insert("event_participants", { event_id: e, user_id: U.owner, score: 0, progress: JSON.stringify({}) });
        return { url: `/api/events/${e}/progress`, body: { score: 42, progress: { step: 1 } }, probe: eventProbe(e, U.owner), attempts: other(404, [
          { as: "other", body: { score: 9999, userId: U.owner, user_id: U.owner }, status: 404, why: "the owner's id in the body is stripped; the UPDATE is scoped to the caller's own participation" },
        ]) };
      } },
      "POST /api/events/:eventId/complete": { seed: async () => {
        const e = await event();
        await insert("event_participants", { event_id: e, user_id: U.owner, score: 5, progress: JSON.stringify({}) });
        return { url: `/api/events/${e}/complete`, body: {}, probe: eventProbe(e, U.owner), attempts: other(404, [
          { as: "other", body: { userId: U.owner }, status: 404, why: "the owner's id in the body is not read: rewards are claimed on the caller's own participation" },
        ]) };
      } },

      // ---------------------------------------------------------------- daily quests: progress rows are per member
      "POST /api/quests/:questId/progress": { seed: async () => {
        const q = await insert("daily_quests", { slug: `xc-${tag()}`, title: "Fixture quest", description: "x", quest_type: "make_drink", target_value: 3, xp_reward: 50, is_active: true });
        // `date` as the app writes it: Drizzle stores a timestamp-without-zone as UTC wall time (pg would store a Date as local time),
        // and the route looks for a row at or after today's midnight in that same encoding.
        const p = await insert("quest_progress", { user_id: U.owner, quest_id: q.id, date: new Date().toISOString().slice(0, 23).replace("T", " "), current_progress: 0, target_progress: 3, status: "active", xp_earned: 50 });
        return { url: `/api/quests/${q.id}/progress`, body: { increment: 1 }, probe: rows(`SELECT * FROM quest_progress WHERE id = $1`, p.id), attempts: other(404, [
          { as: "other", body: { increment: 3, userId: U.owner }, status: 404, why: "the owner's id in the body is not read; the lookup is the caller's own progress row" },
        ]) };
      } },
    };
  },
  notSwept: {
    "POST /api/clubs/:id/join": "no control possible: the route refuses a PRIVATE club to every caller, its creator included (clubs.ts:181, `!club.isPublic` -> 403), "
      + "and a PUBLIC club is open for any member to join; so the private parent has no entitled party whose same call could succeed",
    "POST /api/events/:eventId/join": "seasonal events are global: seasonal_events has no owner and no private flag, and any member may join any active event "
      + "(routes/events.ts:147-192, the same rows GET /api/events/active lists to anyone)",
    "POST /api/competitions/:id/complete": OPEN_COMPETITIONS_SCHEMA,
    "POST /api/competitions/:id/end": OPEN_COMPETITIONS_SCHEMA,
    "POST /api/competitions/:id/start": OPEN_COMPETITIONS_SCHEMA,
    "POST /api/competitions/:id/submit": OPEN_COMPETITIONS_SCHEMA,
    "POST /api/competitions/:id/votes": OPEN_COMPETITIONS_SCHEMA,
  },
};
export default mod;
