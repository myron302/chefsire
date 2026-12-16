/**
 * Links that someone outside ChefSire typed, published to everyone as `<a href>` on ChefSire's origin.
 *
 * React 18 renders a `javascript:` href as given (it only warns), and such a link, clicked in the same tab, runs on
 * chefsire.com with the viewer's session. Two public surfaces took a link from a stranger without asking what scheme it was:
 *  - the wedding vendor directory: `POST /api/wedding/vendor-listings` needs no sign-in, and its `website` was checked only
 *    with zod's `.url()`, which accepts `javascript:alert(1)` and `data:` URLs;
 *  - a couple's public registry (`GET /api/wedding/public-registry/:slug`) returned each stored url as typed.
 * Both are rendered with `target="_blank" rel="noopener"`, which Chromium refuses to run a `javascript:` URL from, so no
 * exploit was shown in Chromium; the registry page also re-checked the scheme in the browser. This is the server holding the
 * rule itself, so a page that renders the field differently (or another browser) does not decide it.
 *
 * L1 a vendor submission whose website is not an http(s) link is refused, and nothing is stored; an ordinary one is accepted.
 * L2 the public directory publishes a stored non-web website as no website, and a scheme-less one as https.
 * L3 the public registry publishes only web links, normalised; the owner still sees what they typed.
 *
 * Real HTTP, the real app, real SQL, on the production-shaped database (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("member web links (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "weblinks");
  const local = new pg.Pool({ ...scratch.config, max: 6 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@weblinks.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { testAuthHeader } = await import("../test-support/auth-test-env");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const { default: app } = await import("../app");
  const insert = makeInsert(local);

  const tag = randomUUID().slice(0, 8);
  const HOSTILE = ["javascript:alert(document.cookie)", "JavaScript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)"];
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  async function call(method: string, path: string, opts: { body?: unknown; as?: string } = {}) {
    const headers: Record<string, string> = opts.as ? { ...testAuthHeader(opts.as) } : {};
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(base() + path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), signal: AbortSignal.timeout(20_000) });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text };
  }
  const listing = (website: string | undefined, name: string) => ({
    businessName: name, category: "Florist", city: "Hartford", state: "CT", plan: "basic", agree: true, ...(website === undefined ? {} : { website }),
  });

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  });
  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("L1: a vendor submission whose website is not an http(s) link is refused, and nothing is stored", async () => {
    for (const [i, website] of HOSTILE.entries()) {
      const name = `Hostile ${i} ${tag}`;
      const r = await call("POST", "/api/wedding/vendor-listings", { body: listing(website, name) });
      assert.equal(r.status, 400, `${website}: ${r.text}`);
      const stored = await local.query(`SELECT 1 FROM wedding_vendor_listings WHERE business_name = $1`, [name]);
      assert.equal(stored.rowCount, 0, `${website} was stored`);
    }
    const ok = await call("POST", "/api/wedding/vendor-listings", { body: listing("https://blooms.example/shop", `Blooms ${tag}`) });
    assert.equal(ok.status, 200, `control: an ordinary website is accepted: ${ok.text}`);
    const row = (await local.query(`SELECT website FROM wedding_vendor_listings WHERE business_name = $1`, [`Blooms ${tag}`])).rows[0];
    assert.equal(row?.website, "https://blooms.example/shop");
  });

  test("L2: the public directory publishes a stored non-web website as none, and a scheme-less one as https", async () => {
    // Rows as an older submit, an import or a hand edit could have left them.
    const rows: Array<[string, string | null, string | null]> = [
      ...HOSTILE.map((w, i): [string, string | null, string | null] => [`Stored hostile ${i} ${tag}`, w, null]),
      [`Schemeless ${tag}`, "www.petals.example/weddings", "https://www.petals.example/weddings"],
      [`Plain ${tag}`, "https://cake.example/", "https://cake.example/"],
    ];
    for (const [name, website] of rows) {
      await local.query(
        `INSERT INTO wedding_vendor_listings (business_name, website, category, city, state, plan, status, agree) VALUES ($1, $2, 'Florist', 'Hartford', 'CT', 'basic', 'published', true)`,
        [name, website],
      );
    }
    const r = await call("GET", "/api/wedding/vendor-listings/public");
    assert.equal(r.status, 200, r.text);
    const byName = new Map<string, any>(r.json.listings.map((l: any) => [l.businessName, l]));
    for (const [name, , published] of rows) {
      assert.ok(byName.has(name), `control: ${name} is in the directory`);
      assert.equal(byName.get(name).website ?? null, published, name);
    }
    assert.doesNotMatch(r.text, /javascript:|vbscript:|data:text/i);
  });

  test("L3: the public registry publishes only web links, normalised; the owner still sees what they typed", async () => {
    const owner = (await insert("users", { username: `registry_${tag}`, email: `registry-${tag}@example.test`, display_name: "Registry" })).id as string;
    const typed = [
      ...HOSTILE.map((url, i) => ({ id: i + 1, name: `Hostile ${i}`, url, icon: "🎁" })),
      { id: 10, name: "Zola", url: "zola.com/registry/ab", icon: "💑" },
      { id: 11, name: "Amazon", url: "https://www.amazon.com/wedding/x", icon: "🎁" },
      { id: 12, name: "Words", url: "our registry", icon: "🎁" },
    ];
    // The owner's own GET creates the table on first use, as production does.
    assert.equal((await call("GET", "/api/wedding/registry-links", { as: owner })).status, 200);
    await local.query(`INSERT INTO wedding_registry_links (user_id, registry_links) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET registry_links = EXCLUDED.registry_links`,
      [owner, JSON.stringify(typed)]);

    const pub = await call("GET", `/api/wedding/public-registry/registry_${tag}`);
    assert.equal(pub.status, 200, pub.text);
    assert.deepEqual(pub.json.registryLinks.map((l: any) => [l.name, l.url]), [
      ["Zola", "https://zola.com/registry/ab"],
      ["Amazon", "https://www.amazon.com/wedding/x"],
    ]);
    assert.doesNotMatch(pub.text, /javascript:|vbscript:|data:text/i);

    const mine = await call("GET", "/api/wedding/registry-links", { as: owner });
    assert.equal(mine.status, 200, mine.text);
    assert.deepEqual(mine.json.registryLinks.map((l: any) => l.url), typed.map((l) => l.url), "the owner's edit form shows what they typed");
  });
}
