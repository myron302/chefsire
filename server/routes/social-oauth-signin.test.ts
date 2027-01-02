/**
 * Facebook and TikTok sign-in through the real auth router and the real strategies, against a local stand-in for each
 * provider. Covers what was wrong before 2027-01-01: no browser binding, refusals answered with a 500, a TikTok profile
 * request TikTok refuses, and a TikTok error that ended the process.
 */
import "../test-support/auth-test-env";
import "../test-support/active-account-status";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import cookieParser from "cookie-parser";
import passport from "passport";
import { PgDialect } from "drizzle-orm/pg-core";

process.env.DATABASE_URL ||= "postgres://app:secret@127.0.0.1:9/chefsire_unreachable_test";
process.env.APP_URL = "https://chefsire.test";
Object.assign(process.env, { FACEBOOK_CLIENT_ID: "fb-id", FACEBOOK_CLIENT_SECRET: "fb-secret", TIKTOK_CLIENT_KEY: "tt-key", TIKTOK_CLIENT_SECRET: "tt-secret" });
for (const name of ["FACEBOOK_REDIRECT_URI", "TIKTOK_REDIRECT_URI"]) delete process.env[name];

const { default: authRouter } = await import("./auth");
const { setupFacebookOAuth } = await import("../services/facebook-oauth.service");
const { setupTikTokOAuth } = await import("../services/tiktok-oauth.service");
const { storage } = await import("../storage");
const { db } = await import("../db/index");

type Answer = { status: number; body: string };
const json = (body: unknown, status = 200): Answer => ({ status, body: JSON.stringify(body) });
const good = {
  fbToken: json({ access_token: "fb-access", token_type: "bearer" }),
  fbProfile: json({ id: "fb-1", name: "Fay Book", first_name: "Fay", last_name: "Book", email: "fay@example.test" }),
  ttToken: json({ access_token: "tt-access", open_id: "tt-1", token_type: "Bearer" }),
  ttProfile: json({ data: { user: { open_id: "tt-1", union_id: "u", avatar_url: "https://p16-sign-va.tiktokcdn.com/new.jpg", display_name: "Tik Chef" } }, error: { code: "ok" } }),
};
let answers = { ...good };
const seen: Array<{ url: string; body: string; auth: string }> = [];
const provider = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const url = req.url!;
    seen.push({ url, body, auth: String(req.headers.authorization ?? "") });
    const a = url.startsWith("/fb/token") ? answers.fbToken : url.startsWith("/fb/me") ? answers.fbProfile : url.startsWith("/tt/token") ? answers.ttToken : answers.ttProfile;
    res.writeHead(a.status, { "content-type": "application/json" }).end(a.body);
  });
});
await new Promise<void>((r) => provider.listen(0, "127.0.0.1", r));
const providerBase = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;

const app = express();
app.use(cookieParser());
app.use(passport.initialize());
app.locals.facebookOAuthAvailable = setupFacebookOAuth();
app.locals.tiktokOAuthAvailable = setupTikTokOAuth();
app.use("/api", authRouter);
app.use((_e: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => { res.status(500).json({ error: "unhandled" }); });
const strategies = passport as unknown as { _strategy(name: string): any };
strategies._strategy("facebook")._oauth2._accessTokenUrl = `${providerBase}/fb/token`;
strategies._strategy("facebook")._profileURL = `${providerBase}/fb/me`;
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(input);
  if (url.startsWith("https://open.tiktokapis.com/v2/oauth/token/")) return realFetch(`${providerBase}/tt/token`, init);
  if (url.startsWith("https://open.tiktokapis.com/v2/user/info/")) return realFetch(`${providerBase}/tt/me${new URL(url).search}`, init);
  return realFetch(input, init);
}) as typeof fetch;

const server = http.createServer(app);
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
test.after(() => { globalThis.fetch = realFetch; for (const s of [server, provider]) { s.close(); s.closeAllConnections?.(); } });

const get = (path: string, cookie?: string) => realFetch(base + path, { redirect: "manual", headers: cookie ? { cookie } : {} });
const NONCE = "Zm9vYmFyYmF6cXV4MTIzNDU2";
const providers = ["facebook", "tiktok"] as const;
type P = (typeof providers)[number];
async function begin(p: P, query = "") {
  const r = await get(`/api/auth/${p}${query}`);
  const to = new URL(r.headers.get("location")!);
  return { r, to, state: to.searchParams.get("state")!, cookie: r.headers.getSetCookie().find((c) => c.startsWith("oauth_flow_"))! };
}
async function finish(p: P, state: string, cookie: string | undefined, extra = "&code=abc") {
  const r = await get(`/api/auth/${p}/callback?state=${state}${extra}`, cookie?.split(";")[0]);
  return { r, to: new URL(r.headers.get("location") ?? "/none", "https://x.test"), session: r.headers.getSetCookie().some((c) => c.startsWith("auth_token=")) };
}
const member = (over: object = {}) => ({ id: "member-1", email: "m@example.test", username: "m", authVersion: 1, avatar: null, ...over });
const created: any[] = [];
function database(t: test.TestContext, o: { existing?: object; emailOwner?: object } = {}) {
  created.length = 0; seen.length = 0; answers = { ...good };
  t.mock.method(db.query.users, "findFirst", async () => o.existing);
  t.mock.method(storage, "findByEmail", async () => o.emailOwner as any);
  t.mock.method(storage, "createUser", async (u: any) => { created.push(u); return member(u) as any; });
}

test("start: sends the member to the provider with our callback, minimal scope and a browser-bound state", async () => {
  const fb = await begin("facebook"), tt = await begin("tiktok");
  assert.equal(fb.to.host + fb.to.pathname, "www.facebook.com/v24.0/dialog/oauth");
  assert.equal(fb.to.searchParams.get("redirect_uri"), "https://chefsire.test/api/auth/facebook/callback");
  assert.equal(fb.to.searchParams.get("scope"), "email,public_profile");
  assert.equal(tt.to.host + tt.to.pathname, "www.tiktok.com/v2/auth/authorize/");
  assert.equal(tt.to.searchParams.get("redirect_uri"), "https://chefsire.test/api/auth/tiktok/callback");
  assert.equal(tt.to.searchParams.get("client_key"), "tt-key");
  assert.equal(tt.to.searchParams.get("scope"), "user.info.basic");
  for (const [p, x] of [["facebook", fb], ["tiktok", tt]] as const) {
    assert.ok(x.cookie.startsWith(`oauth_flow_${x.state}=`));
    assert.match(x.cookie, /HttpOnly/i);
    assert.match(x.cookie, new RegExp(`Path=/api/auth/${p}(;|$)`));
  }
});

for (const p of providers) {
  test(`${p}: a new member is created, signed in and returned where they were going`, async (t) => {
    database(t);
    const a = await begin(p, `?client_state=${NONCE}&next=${encodeURIComponent("/recipes/9?tab=a#c")}`);
    const b = await finish(p, a.state, a.cookie);
    assert.equal(b.r.status, 302);
    assert.equal(b.session, true, b.to.href);
    assert.equal(b.to.pathname + b.to.hash, "/recipes/9#c");
    assert.equal(b.to.searchParams.get("google-login"), "success");
    assert.equal(b.to.searchParams.get("oauth_state"), NONCE);
    assert.equal(created.length, 1);
    assert.equal(created[0].emailVerifiedAt, null, "never born verified");
    assert.equal(created[0][`${p}Id`], p === "facebook" ? "fb-1" : "tt-1");
    assert.equal(created[0].displayName, p === "facebook" ? "Fay Book" : "Tik Chef");
  });

  test(`${p}: a returning member is signed in, not duplicated`, async (t) => {
    database(t, { existing: member({ avatar: "https://media.example.test/mine.webp" }) });
    const a = await begin(p);
    const b = await finish(p, a.state, a.cookie);
    assert.equal(b.session, true);
    assert.equal(created.length, 0);
  });

  test(`${p}: a callback this browser did not start, or already used, never signs anyone in or reaches the provider`, async (t) => {
    database(t);
    const attacker = await begin(p), victim = await begin(p);
    for (const [state, cookie] of [[attacker.state, undefined], [attacker.state, victim.cookie], ["short", undefined], ["", undefined]] as const) {
      const r = await finish(p, state, cookie);
      assert.equal(r.to.pathname + r.to.search, `/login?error=${p}-auth-failed`);
      assert.equal(r.session, false);
    }
    assert.equal(seen.length, 0);
    assert.equal((await finish(p, victim.state, victim.cookie)).session, true);
    assert.equal((await finish(p, victim.state, victim.cookie)).session, false, "replay");
  });

  test(`${p}: a flow started with the other provider is refused`, async (t) => {
    database(t);
    const other = await begin(p === "facebook" ? "tiktok" : "facebook");
    assert.match(other.cookie, new RegExp(`Path=/api/auth/${p === "facebook" ? "tiktok" : "facebook"}(;|$)`), "the browser will not send it here");
  });

  test(`${p}: Cancel, and every broken provider answer, lands on the login page with the server still up`, async (t) => {
    database(t);
    const cancelled = await begin(p);
    const c = await finish(p, cancelled.state, cancelled.cookie, "&error=access_denied&error_description=no");
    assert.equal(c.to.search, `?error=${p}-auth-failed`);
    const bad: Answer[] = [{ status: 400, body: '{"error":"invalid_grant"}' }, { status: 500, body: "<html>" }, { status: 200, body: "<html>" }, { status: 200, body: "{}" }];
    // A bare `null` from Facebook would throw inside the shared passport-oauth2 library, as it would for Google. Only the
    // provider itself could send one, so it is left alone; TikTok's exchange is ours and handles it.
    if (p === "tiktok") bad.push({ status: 200, body: "null" });
    for (const step of p === "facebook" ? (["fbToken"] as const) : (["ttToken", "ttProfile"] as const)) {
      for (const answer of bad) {
        answers = { ...good, [step]: answer };
        const a = await begin(p);
        const r = await finish(p, a.state, a.cookie);
        assert.equal(r.r.status, 302, `${step} ${answer.status} ${answer.body}`);
        assert.equal(r.to.search, `?error=${p}-auth-failed`);
        assert.equal(r.session, false);
      }
    }
    assert.equal(created.length, 0);
    assert.equal((await get("/api/auth/providers")).status, 200);
  });
}

test("facebook: no email, or an email that already has an account, is explained and links nothing", async (t) => {
  database(t, { emailOwner: member() });
  let a = await begin("facebook");
  assert.equal((await finish("facebook", a.state, a.cookie)).to.search, "?error=facebook-account-exists");
  answers = { ...good, fbProfile: json({ id: "fb-1", name: "Fay Book" }) };
  a = await begin("facebook");
  assert.equal((await finish("facebook", a.state, a.cookie)).to.search, "?error=facebook-email-required");
  assert.equal(created.length, 0);
});

test("tiktok: asks only for what user.info.basic allows, and sends the secret in the body, never a URL", async (t) => {
  database(t);
  const a = await begin("tiktok");
  await finish("tiktok", a.state, a.cookie);
  const [token, profile] = seen;
  assert.equal(new URLSearchParams(token.body).get("client_secret"), "tt-secret");
  assert.equal(new URLSearchParams(token.body).get("redirect_uri"), "https://chefsire.test/api/auth/tiktok/callback");
  assert.equal(new URL(profile.url, providerBase).searchParams.get("fields"), "open_id,union_id,avatar_url,display_name");
  assert.equal(profile.auth, "Bearer tt-access");
  assert.ok(seen.every((x) => !x.url.includes("tt-secret") && !x.url.includes("tt-access")));
});

test("tiktok: refreshes a TikTok picture but never replaces one the member chose", async (t) => {
  for (const [avatar, writes] of [["https://p16-sign-va.tiktokcdn.com/old.jpg", 1], [null, 1], ["https://media.example.test/mine.webp", 0], ["https://tiktokcdn.com.evil.test/x", 0]] as const) {
    await t.test(String(avatar), async (s) => {
      database(s, { existing: member({ avatar }) });
      let updates = 0;
      let condition: { sql: string; params: unknown[] } | undefined;
      s.mock.method(db, "update", () => { updates += 1; return { set: () => ({ where: async (c: any) => { condition = new PgDialect().sqlToQuery(c); } }) } as any; });
      const a = await begin("tiktok");
      assert.equal((await finish("tiktok", a.state, a.cookie)).session, true);
      assert.equal(updates, writes);
      // The write holds only while the picture is still the one that was read, so a concurrent save is not undone.
      if (writes) {
        assert.match(condition!.sql, avatar === null ? /"avatar" is null/ : /"avatar" = \$2/);
        assert.deepEqual(condition!.params, avatar === null ? ["member-1"] : ["member-1", avatar]);
      }
    });
  }
});

test("providers: reports which buttons to show", async () => {
  assert.deepEqual(await (await get("/api/auth/providers")).json(), { facebook: true, tiktok: true });
  app.locals.tiktokOAuthAvailable = false;
  try {
    assert.deepEqual(await (await get("/api/auth/providers")).json(), { facebook: true, tiktok: false });
  } finally { app.locals.tiktokOAuthAvailable = true; }
});
