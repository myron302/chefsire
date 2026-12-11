/**
 * Cross-member POST cases: drinks-campaigns -- a creator's campaigns and everything hanging off one (rollout and unlock controls,
 * experiments, CTA variants, goals, pinning, templates, clones, playbook profiles, the dashboard's action center), plus the three
 * engagement writes any viewer makes on a campaign (follow, surface/spotlight analytics, CTA-variant analytics). See
 * server/routes/cross-member-create.postgres.test.ts for what each case proves.
 *
 * OWNER-ONLY. Every creator write loads the campaign with `creator_user_id = req.user.id` first (loadCampaignForOwnerOrThrow /
 * requireOwnedCreatorCampaign in routes/drinks.ts, or the same WHERE inline), and a child (experiment, variant, template, playbook) is
 * then looked up under THAT campaign or under the caller's own creator id. So the walk-arounds are the attacker's own campaign paired
 * with the owner's child id, and the owner's id in the body.
 *
 * CALLER-RELATION. Follow and the analytics events are open to whoever can SEE the campaign (canViewerSeeCreatorCampaign): a public
 * campaign to anyone, signed in or not. The private variant used here is a FOLLOWERS-only campaign of U.creator's that U.owner can see
 * because U.owner follows U.creator; the attacker follows nobody.
 */
import { randomUUID } from "node:crypto";
import type { CaseModule, Who } from "../cross-member-write/types";

const mod: CaseModule = {
  name: "drinks-campaigns",
  cases: (ctx) => {
    const { U, local, insert, rows, byId, other } = ctx;
    const tag = () => randomUUID().slice(0, 8);
    const day = 86400_000;
    /** A timestamp-without-zone value as Drizzle writes it (UTC wall time); a JS Date through pg would be stored as local time. */
    const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString().slice(0, 23).replace("T", " ");
    const campaign = async (by: string, values: Record<string, unknown> = {}) =>
      (await insert("creator_campaigns", { creator_user_id: by, slug: `xc-${tag()}-${tag()}`, name: `Fixture campaign ${tag()}`, visibility: "public", is_active: true, ...values })).id as string;
    /** A public campaign in a staged rollout: followers now, public in three days -- so there is a next unlock to delay, release or pause. */
    const rolloutCampaign = (by: string, values: Record<string, unknown> = {}) =>
      campaign(by, { rollout_mode: "followers_first", is_rollout_active: true, unlock_public_at: at(3 * day), ...values });
    const campaignProbe = (id: string) => rows(`SELECT c.*,
        (SELECT json_agg(e ORDER BY e.id) FROM creator_campaign_rollout_timeline_events e WHERE e.campaign_id = c.id) AS timeline,
        (SELECT json_agg(x ORDER BY x.id) FROM creator_campaign_experiments x WHERE x.campaign_id = c.id) AS experiments,
        (SELECT json_agg(v ORDER BY v.id) FROM creator_campaign_cta_variants v WHERE v.campaign_id = c.id) AS variants,
        (SELECT json_agg(g ORDER BY g.id) FROM creator_campaign_goals g WHERE g.campaign_id = c.id) AS goals
      FROM creator_campaigns c WHERE c.id = $1`, id);
    /** Everything any viewer's engagement write lands in, for one campaign. */
    const engagementProbe = (id: string) => rows(`SELECT c.id, c.visibility,
        (SELECT json_agg(f ORDER BY f.id) FROM creator_campaign_follows f WHERE f.campaign_id = c.id) AS follows,
        (SELECT json_agg(s ORDER BY s.id) FROM creator_campaign_surface_events s WHERE s.campaign_id = c.id) AS surface,
        (SELECT json_agg(s ORDER BY s.id) FROM creator_campaign_spotlight_events s WHERE s.campaign_id = c.id) AS spotlight,
        (SELECT json_agg(v ORDER BY v.id) FROM creator_campaign_variant_events v WHERE v.campaign_id = c.id) AS variant_events
      FROM creator_campaigns c WHERE c.id = $1`, id);
    const ownersCampaigns = rows(`SELECT * FROM creator_campaigns WHERE creator_user_id = $1 ORDER BY id`, U.owner);
    const ownersPlaybooks = rows(`SELECT * FROM creator_campaign_playbook_profiles WHERE creator_user_id = $1 ORDER BY id`, U.owner);
    const ownersTemplates = rows(`SELECT * FROM creator_campaign_templates WHERE creator_user_id = $1 ORDER BY id`, U.owner);
    const playbook = async (by: string) => (await insert("creator_campaign_playbook_profiles", { creator_user_id: by, name: `Fixture playbook ${tag()}` })).id as string;
    const template = async (by: string) => (await insert("creator_campaign_templates", {
      creator_user_id: by, name: `Fixture template ${tag()}`, blueprint: JSON.stringify({
        campaign: { name: `Templated ${tag()}`, description: null, visibility: "public", startsAt: null, endsAt: null, isActive: true },
        links: [], variants: [], linkedDrafts: { drops: [], posts: [], roadmap: [] },
        defaults: { resetDates: true, copyLinkedDrafts: false, copyCtaVariants: false },
      }),
    })).id as string;
    /** U.owner follows U.creator (follows is global; added once). */
    const ownerFollowsCreator = async () => {
      const has = await local.query(`SELECT 1 FROM follows WHERE follower_id = $1 AND following_id = $2`, [U.owner, U.creator]);
      if (!has.rowCount) await insert("follows", { follower_id: U.owner, following_id: U.creator });
    };
    /** A FOLLOWERS-only campaign of U.creator's: U.owner (a follower) may see it, the attacker may not. */
    const followersOnly = async (values: Record<string, unknown> = {}) => {
      await ownerFollowsCreator();
      return campaign(U.creator, { visibility: "followers", ...values });
    };
    const bodyClaim = (body: Record<string, unknown>, who: string) => ({ ...body, userId: who, user_id: who, creatorUserId: who });
    const hiddenWhy = "a followers-only campaign of a creator the caller does not follow: the same 404 as no campaign (a public campaign is open to anyone, signed in or not, by design)";

    /** An owner-only campaign write with no child id: other + creator are refused, and the owner's id in the body changes nothing.
     * U.creator is a creator U.owner follows (made sure of in the seed, not left to case order). That tie is to U.owner the person, and
     * no GET's status shows it: who follows whom answers every member 200, and the owner's campaign is public. So it is named unproved. */
    const ownerOnly = (path: string, body: Record<string, unknown>, opts: { seed?: (id: string) => Promise<void>; campaign?: () => Promise<string>; probe?: (id: string) => () => Promise<string>; ownerStatus?: number } = {}) => ({ ownerStatus: opts.ownerStatus, seed: async () => {
      await ownerFollowsCreator();
      const c = await (opts.campaign ?? (() => campaign(U.owner)))();
      await opts.seed?.(c);
      return { url: `/api/drinks/campaigns/${c}/${path}`, body, probe: (opts.probe ?? campaignProbe)(c), attempts: other(404, [
        { as: "creator", holds: { relation: "a creator the owner follows", unproved: "follows answer every member 200 (follows.ts /status/:targetId, posts.ts /follows/:a/:b) and the owner's campaign is public, so no status tells this tie from none; the follows row is inserted by ownerFollowsCreator above" }, status: 404, why: "a creator the owner follows is still not the campaign's creator" },
        { as: "other", body: bodyClaim(body, U.owner), status: 404, why: "the owner's id in the body is not read: ownership is creator_user_id = the caller" },
      ]) };
    } });

    /** An action-center write: the action key is `${campaignId}:${actionType}` and is looked up among the CALLER's own campaigns' actions. */
    const actionCase = (verb: "dismiss" | "snooze" | "complete" | "reopen") => ({ seed: async () => {
      const c = await campaign(U.owner);
      // A goal at 0% of its target puts a review_goal_progress action on the campaign (loadCreatorCampaignActionCenterRaw).
      await insert("creator_campaign_goals", { campaign_id: c, goal_type: "followers", target_value: 500, label: "Fixture goal" });
      const actionKey = `${c}:review_goal_progress`;
      if (verb === "reopen") {
        await insert("creator_campaign_action_states", { user_id: U.owner, campaign_id: c, action_type: "review_goal_progress", action_key: actionKey, state: "dismissed" });
      }
      const mine = await campaign(U.other);
      await insert("creator_campaign_goals", { campaign_id: mine, goal_type: "followers", target_value: 500, label: "Attacker's goal" });
      const body = verb === "snooze" ? { campaignId: c, durationDays: 3 } : { campaignId: c };
      return { url: `/api/drinks/creator-dashboard/campaign-actions/${encodeURIComponent(actionKey)}/${verb}`, body,
        probe: rows(`SELECT c.*, (SELECT json_agg(s ORDER BY s.id) FROM creator_campaign_action_states s WHERE s.campaign_id = c.id OR s.action_key LIKE c.id || ':%') AS states
          FROM creator_campaigns c WHERE c.id = $1`, c),
        attempts: other(404, [
          { as: "other", body: verb === "snooze" ? { durationDays: 3 } : {}, status: 404, why: "without the campaignId filter: still only the caller's own campaigns' actions are candidates" },
          { as: "other", body: verb === "snooze" ? { campaignId: mine, durationDays: 3 } : { campaignId: mine }, status: 404,
            why: "the attacker's own campaign (which has an action of its own) as the filter, the owner's action key in the path" },
          { as: "creator", holds: "none", status: 404 },
        ]) };
    } });

    /** A caller-relation analytics write on a followers-only campaign: U.owner (a follower) is entitled, the attacker is not. */
    const engagement = (path: (c: string, v: string) => string, body: Record<string, unknown>, values: Record<string, unknown> = {}, extra: (c: string, v: string) => Promise<Array<{ as: Who; url?: string; body?: unknown; status: number; why?: string }>> = async () => []) => ({ ownerStatus: 201, seed: async () => {
      const c = await followersOnly(values);
      const v = (await insert("creator_campaign_cta_variants", { campaign_id: c, label: "A", cta_text: "Follow along", is_active: true })).id as string;
      return { url: path(c, v), body, probe: engagementProbe(c), attempts: other(404, [
        { as: "other", body: bodyClaim(body, U.owner), status: 404, why: `${hiddenWhy}; a follower's id in the body is not a follow` },
        { as: "customer", holds: "none", status: 404 },
        ...(await extra(c, v)),
      ]) };
    } });

    return {
      // ---------------------------------------------------------------- rollout and unlock controls (owner-only, loadCampaignForOwnerOrThrow)
      "POST /api/drinks/campaigns/:id/rollout": ownerOnly("rollout", { rolloutMode: "followers_first", unlockPublicAt: new Date(Date.now() + 5 * day).toISOString(), rolloutNotes: "xc rollout" }, { ownerStatus: 201 }),
      "POST /api/drinks/campaigns/:id/unlock-controls/delay": ownerOnly("unlock-controls/delay", { hours: 24 }, { campaign: () => rolloutCampaign(U.owner) }),
      "POST /api/drinks/campaigns/:id/unlock-controls/release-now": ownerOnly("unlock-controls/release-now", {}, { campaign: () => rolloutCampaign(U.owner) }),
      "POST /api/drinks/campaigns/:id/unlock-controls/pause": ownerOnly("unlock-controls/pause", {}, { campaign: () => rolloutCampaign(U.owner) }),
      "POST /api/drinks/campaigns/:id/unlock-controls/resume": ownerOnly("unlock-controls/resume", {}, {
        campaign: () => rolloutCampaign(U.owner, { is_rollout_paused: true, rollout_paused_at: at(-3600_000) }),
      }),

      // ---------------------------------------------------------------- children created under the campaign (owner-only)
      "POST /api/drinks/campaigns/:id/experiments": ownerOnly("experiments", { experimentType: "strengthen_cta", label: "xc experiment", hypothesis: "a stronger CTA" }, { ownerStatus: 201 }),
      "POST /api/drinks/campaigns/:id/variants": ownerOnly("variants", { label: "xc variant", ctaText: "Join in", ctaTargetType: "follow", isActive: true }, {
        ownerStatus: 201,
        // isActive deactivates every other variant of the campaign first; the probe holds them all.
        seed: async (c) => { await insert("creator_campaign_cta_variants", { campaign_id: c, label: "Existing", cta_text: "Existing CTA", is_active: true }); },
      }),
      "POST /api/drinks/campaigns/:id/goals": ownerOnly("goals", { goalType: "followers", targetValue: 25, label: "xc goal" }, { ownerStatus: 201 }),

      ...Object.fromEntries((["complete", "cancel"] as const).map((verb) => [`POST /api/drinks/campaigns/:id/experiments/:experimentId/${verb}`, { seed: async () => {
        const c = await campaign(U.owner);
        const e = await insert("creator_campaign_experiments", { campaign_id: c, experiment_type: "strengthen_cta", label: "Fixture experiment", status: "active" });
        const mine = await campaign(U.other);
        return { url: `/api/drinks/campaigns/${c}/experiments/${e.id}/${verb}`, body: {}, probe: byId("creator_campaign_experiments", e.id), attempts: other(404, [
          { as: "other", url: `/api/drinks/campaigns/${mine}/experiments/${e.id}/${verb}`, status: 404, why: "the attacker's own campaign, the owner's experiment id" },
          { as: "creator", holds: "none", status: 404 },
        ]) };
      } }])),

      // ---------------------------------------------------------------- pinning (owner-only; pin also unpins the creator's other campaigns)
      "POST /api/drinks/campaigns/:id/pin": { seed: async () => {
        await local.query(`UPDATE creator_campaigns SET is_pinned = false WHERE creator_user_id = $1`, [U.owner]);
        await campaign(U.owner, { is_pinned: true });
        const c = await campaign(U.owner);
        return { url: `/api/drinks/campaigns/${c}/pin`, body: {}, probe: ownersCampaigns, attempts: other(404, [
          { as: "creator", holds: "none", status: 404 },
          { as: "other", body: { userId: U.owner, creatorUserId: U.owner }, status: 404, why: "the owner's id in the body is not read" },
        ]) };
      } },
      "POST /api/drinks/campaigns/:id/unpin": { seed: async () => {
        await local.query(`UPDATE creator_campaigns SET is_pinned = false WHERE creator_user_id = $1`, [U.owner]);
        const c = await campaign(U.owner, { is_pinned: true });
        return { url: `/api/drinks/campaigns/${c}/unpin`, body: {}, probe: byId("creator_campaigns", c), attempts: other(404, [
          { as: "creator", holds: "none", status: 404 },
        ]) };
      } },

      // ---------------------------------------------------------------- templates and clones (owner-only; the new rows would be the CALLER's)
      "POST /api/drinks/campaigns/:id/save-template": { ownerStatus: 201, seed: async () => {
        await template(U.owner);
        const c = await campaign(U.owner);
        const body = { templateName: `xc template ${tag()}`, templateDescription: "saved from the campaign" };
        return { url: `/api/drinks/campaigns/${c}/save-template`, body, probe: ownersTemplates, attempts: other(404, [
          { as: "creator", holds: "none", status: 404, why: "saving someone else's campaign as one's own template would copy its links, variants and drafts" },
          { as: "other", body: bodyClaim(body, U.owner), status: 404, why: "the owner's id in the body is not read" },
        ]) };
      } },
      "POST /api/drinks/campaigns/:id/clone": { ownerStatus: 201, seed: async () => {
        const c = await campaign(U.owner);
        await insert("creator_campaign_cta_variants", { campaign_id: c, label: "A", cta_text: "Owner's CTA", is_active: true });
        const body = { newName: `xc clone ${tag()}`, copyLinkedDrafts: false };
        return { url: `/api/drinks/campaigns/${c}/clone`, body, probe: ownersCampaigns, attempts: other(404, [
          { as: "creator", holds: "none", status: 404 },
          { as: "other", body: bodyClaim(body, U.owner), status: 404, why: "the owner's id in the body does not make the clone the owner's (or the caller's)" },
        ]) };
      } },
      "POST /api/drinks/campaign-templates/:id/create-campaign": { ownerStatus: 201, seed: async () => {
        const t = await template(U.owner);
        const body = { newName: `xc from template ${tag()}` };
        return { url: `/api/drinks/campaign-templates/${t}/create-campaign`, body,
          probe: rows(`SELECT (SELECT json_agg(t) FROM creator_campaign_templates t WHERE t.id = $2) AS template,
            (SELECT json_agg(c ORDER BY c.id) FROM creator_campaigns c WHERE c.creator_user_id = $1) AS campaigns`, U.owner, t),
          attempts: other(404, [
            { as: "creator", holds: "none", status: 404, why: "a template is looked up with creator_user_id = the caller" },
            { as: "other", body: bodyClaim(body, U.owner), status: 404, why: "the owner's id in the body is not read" },
          ]) };
      } },

      // ---------------------------------------------------------------- playbook profiles (owner-only; campaign AND playbook must be the caller's)
      "POST /api/drinks/campaigns/:id/save-playbook-profile": { ownerStatus: 201, seed: async () => {
        await playbook(U.owner);
        const c = await campaign(U.owner);
        const body = { name: `xc saved playbook ${tag()}`, notes: "from the campaign" };
        return { url: `/api/drinks/campaigns/${c}/save-playbook-profile`, body, probe: ownersPlaybooks, attempts: other(404, [
          { as: "creator", holds: "none", status: 404 },
          { as: "other", body: bodyClaim(body, U.owner), status: 404, why: "the owner's id in the body is not read" },
        ]) };
      } },
      "POST /api/drinks/campaigns/:id/update-playbook-from-campaign": { seed: async () => {
        const p = await playbook(U.owner);
        const c = await campaign(U.owner);
        const mine = await campaign(U.other);
        const myPlaybook = await playbook(U.other);
        const body = { playbookProfileId: p, notes: `xc evolved ${tag()}`, versionLabel: "v2" };
        return { url: `/api/drinks/campaigns/${c}/update-playbook-from-campaign`, body, probe: byId("creator_campaign_playbook_profiles", p), attempts: other(404, [
          { as: "other", url: `/api/drinks/campaigns/${mine}/update-playbook-from-campaign`, status: 404,
            why: "the attacker's own campaign, the owner's playbook id in the body: the playbook is looked up with creator_user_id = the caller" },
          { as: "other", body: { playbookProfileId: myPlaybook, notes: "copied" }, status: 404,
            why: "the attacker's OWN playbook evolved from the owner's campaign would copy the owner's strategy into it: refused at the campaign" },
          { as: "creator", holds: "none", status: 404 },
        ]) };
      } },
      "POST /api/drinks/campaigns/:id/create-playbook-fork": { ownerStatus: 201, seed: async () => {
        const p = await playbook(U.owner);
        const c = await campaign(U.owner);
        const mine = await campaign(U.other);
        const body = { parentPlaybookProfileId: p, name: `xc fork ${tag()}` };
        return { url: `/api/drinks/campaigns/${c}/create-playbook-fork`, body, probe: ownersPlaybooks, attempts: other(404, [
          { as: "other", url: `/api/drinks/campaigns/${mine}/create-playbook-fork`, status: 404,
            why: "the attacker's own campaign forking the owner's playbook (named as the parent): the parent is looked up with creator_user_id = the caller" },
          { as: "other", body: { name: `xc stolen fork ${tag()}` }, status: 404,
            why: "no parent named: the fork would be a new playbook of the CALLER's built from the owner's campaign; refused at the campaign" },
          { as: "creator", holds: "none", status: 404 },
        ]) };
      } },
      "POST /api/drinks/creator-dashboard/campaign-playbook-profiles/:id/apply-to-campaign/:campaignId": { seed: async () => {
        const p = await playbook(U.owner);
        const c = await campaign(U.owner);
        const myPlaybook = await playbook(U.other);
        const mine = await campaign(U.other);
        return { url: `/api/drinks/creator-dashboard/campaign-playbook-profiles/${p}/apply-to-campaign/${c}`, body: {},
          probe: rows(`SELECT (SELECT json_agg(c ORDER BY c.id) FROM creator_campaigns c WHERE c.id = ANY($1::varchar[])) AS campaigns,
            (SELECT json_agg(e ORDER BY e.id) FROM creator_campaign_rollout_timeline_events e WHERE e.campaign_id = ANY($1::varchar[])) AS timeline`, [c, mine]),
          attempts: other(404, [
            { as: "other", url: `/api/drinks/creator-dashboard/campaign-playbook-profiles/${myPlaybook}/apply-to-campaign/${c}`, status: 404, why: "the attacker's own playbook applied to the owner's campaign" },
            { as: "other", url: `/api/drinks/creator-dashboard/campaign-playbook-profiles/${p}/apply-to-campaign/${mine}`, status: 404, why: "the owner's playbook applied to the attacker's own campaign (it would copy the owner's strategy)" },
            { as: "creator", holds: "none", status: 404 },
          ]) };
      } },

      // ---------------------------------------------------------------- the creator dashboard's action center (owner-only)
      "POST /api/drinks/creator-dashboard/campaign-actions/:actionKey/dismiss": actionCase("dismiss"),
      "POST /api/drinks/creator-dashboard/campaign-actions/:actionKey/snooze": actionCase("snooze"),
      "POST /api/drinks/creator-dashboard/campaign-actions/:actionKey/complete": actionCase("complete"),
      "POST /api/drinks/creator-dashboard/campaign-actions/:actionKey/reopen": actionCase("reopen"),

      // ---------------------------------------------------------------- engagement on a campaign the caller cannot see (caller-relation)
      "POST /api/drinks/campaigns/:id/follow": engagement((c) => `/api/drinks/campaigns/${c}/follow`, { surface: "following_feed" }, {}, async (c, v) => [
        { as: "other", body: { surface: "following_feed", variantId: v }, status: 404, why: "naming the campaign's own CTA variant does not get past the visibility check" },
      ]),
      "POST /api/drinks/campaigns/:id/surface-events": engagement((c) => `/api/drinks/campaigns/${c}/surface-events`, { eventType: "view_campaign", surface: "following_feed" }),
      "POST /api/drinks/campaigns/:id/spotlight-events": engagement((c) => `/api/drinks/campaigns/${c}/spotlight-events`,
        { eventType: "click_pinned_campaign", surface: "creator_public_page" }, { is_pinned: true }),
      "POST /api/drinks/campaigns/:id/variants/:variantId/events": engagement((c, v) => `/api/drinks/campaigns/${c}/variants/${v}/events`, { eventType: "click_variant_cta" }, {}, async (c, v) => {
        const theirs = await campaign(U.other);
        return [{ as: "other", url: `/api/drinks/campaigns/${theirs}/variants/${v}/events`, status: 404, why: "the attacker's own public campaign paired with the hidden campaign's variant id" }];
      }),
    };
  },
};
export default mod;
