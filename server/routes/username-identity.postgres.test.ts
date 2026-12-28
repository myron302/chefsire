/**
 * A username names one member, ignoring letter case, everywhere a typed name is turned into an account.
 *
 * Two defects, both on `main` before this suite:
 *  - `getUserByUsername` used `ILIKE` with the typed name as the pattern, so `_` and `%` were wildcards. Starting a DM with
 *    "john_doe" (the inbox looks the name up through `/api/users/username/:name`) could open it with "john-doe".
 *  - `PUT /api/users/:id` accepted any username. Signup refuses a name another account has in any letter case, but the
 *    profile edit did not, and the unique index is case-sensitive, so a member could rename themselves "ALICE" while "alice"
 *    existed. That stopped alice signing in by username and let the lookups answer either account.
 *
 * Real routers (auth, users, marketplace) on a real local PostgreSQL (CS_TEST_PG_URL), with the unique index production has
 * on the name as stored.
 */
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import cookieParser from "cookie-parser";
import type { AddressInfo } from "node:net";
import { PG_URL, connectLocalPg, ddl, makeCaller } from "../test-support/authz-pg-harness";

if (!PG_URL) {
  test("username identity (requires CS_TEST_PG_URL)", { skip: true }, () => {});
} else {
  const local = await connectLocalPg();
  const schema = await import("../../shared/schema");
  const { default: auth } = await import("./auth");
  const { default: usersRouter } = await import("./users");
  const { default: marketplace } = await import("./marketplace");
  const { default: bcryptjs } = await import("bcryptjs");
  const { AuthService } = await import("../services/auth.service");

  await local.query(`
    DROP TABLE IF EXISTS products, email_verification_tokens, users CASCADE;
    ${ddl(schema.users, "users", ", UNIQUE (username), UNIQUE (email)")};
    CREATE UNIQUE INDEX users_email_lower_unique ON users (lower(email));
    ${ddl(schema.products, "products")};
  `);

  const app = express();
  app.set("trust proxy", true);
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api", auth);
  app.use("/api/users", usersRouter);
  app.use("/api/marketplace", marketplace);
  const server = app.listen(0, "127.0.0.1");
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.query("DROP TABLE IF EXISTS products, email_verification_tokens, users CASCADE");
    await local.end();
  });

  const ids: Record<string, string> = {};
  const PASSWORD = "correct horse battery";
  const hash = await bcryptjs.hash(PASSWORD, 4);
  const seed = async (username: string) => {
    ids[username] = (await local.query(
      `INSERT INTO users (username, email, display_name, password, email_verified_at, auth_version, is_private)
       VALUES ($1, $2, $1, $3, now(), 1, false) RETURNING id`,
      [username, `${username.toLowerCase()}.${Object.keys(ids).length}@example.test`, hash],
    )).rows[0].id;
    return ids[username];
  };
  const call = makeCaller(base, (who) => ids[who]);
  const usernameOf = async (id: string) => (await local.query("SELECT username FROM users WHERE id = $1", [id])).rows[0]?.username;
  let ip = 0;
  const login = (identifier: string) =>
    fetch(`${base()}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": `10.9.${(++ip >> 8) & 255}.${ip & 255}` },
      body: JSON.stringify({ email: identifier, password: PASSWORD }),
    });

  test("U1 a typed username is matched exactly, ignoring case: `_` and `%` are not wildcards", async () => {
    const dash = await seed("john-doe");
    await seed("johnxdoe");
    for (const path of ["/api/users/username/john_doe", "/api/users/username/%25", "/api/users/username/john%25",
      "/api/users/username/j_hn-doe", "/api/users/john_doe", "/api/marketplace/storefront/john_doe", "/api/marketplace/storefront/%25"]) {
      const res = await call("GET", path, "anon");
      assert.equal(res.status, 404, `${path} must name nobody, got ${res.status} ${res.text.slice(0, 120)}`);
    }
    // Case is still ignored, so the DM inbox's "Chefsire" vs "chefsire" lookup keeps working.
    for (const path of ["/api/users/username/JOHN-DOE", "/api/users/John-Doe", "/api/marketplace/storefront/john-DOE"]) {
      const res = await call("GET", path, "anon");
      assert.equal(res.status, 200, `${path}: ${res.text.slice(0, 120)}`);
      assert.equal(res.json?.id ?? res.json?.storefront?.seller?.id, dash, path);
    }
  });

  test("U2 a legacy pair of case variants: the exact spelling wins, any other spelling names nobody", async () => {
    const upper = await seed("Twin");
    const lower = await seed("twin");
    assert.equal((await call("GET", "/api/users/username/Twin", "anon")).json?.id, upper);
    assert.equal((await call("GET", "/api/users/username/twin", "anon")).json?.id, lower);
    assert.equal((await call("GET", "/api/users/username/TWIN", "anon")).status, 404);
    // Either member can still save their profile with the name they already have.
    const saved = await call("PUT", `/api/users/${upper}`, "Twin", { username: "Twin", bio: "still me" });
    assert.equal(saved.status, 200, saved.text);
    assert.equal(saved.json?.user?.bio, "still me");
  });

  test("U3 the profile edit refuses another member's username in any letter case, and the victim can still sign in", async () => {
    const alice = await seed("alice");
    const mallory = await seed("mallory");
    for (const name of ["ALICE", "Alice", " alice ", "alice"]) {
      const res = await call("PUT", `/api/users/${mallory}`, "mallory", { username: name, bio: "imposter" });
      assert.equal(res.status, 400, `${JSON.stringify(name)}: ${res.text}`);
      assert.match(res.json?.message ?? "", /taken/i);
    }
    assert.equal(await usernameOf(mallory), "mallory", "nothing was written");
    assert.equal((await local.query("SELECT bio FROM users WHERE id = $1", [mallory])).rows[0].bio, null, "no other field either");
    assert.equal((await login("alice")).status, 200, "alice still signs in by username");
    assert.equal((await call("GET", "/api/users/username/alice", "anon")).json?.id, alice);

    for (const blank of ["", "   "]) {
      const res = await call("PUT", `/api/users/${mallory}`, "mallory", { username: blank });
      assert.equal(res.status, 400, `${JSON.stringify(blank)}: ${res.text}`);
    }
    assert.equal(await usernameOf(mallory), "mallory");

    const renamed = await call("PUT", `/api/users/${mallory}`, "mallory", { username: "  mallory2  " });
    assert.equal(renamed.status, 200, renamed.text);
    assert.equal(await usernameOf(mallory), "mallory2", "trimmed, as signup does");
    // A member may change the case of their own name.
    const recased = await call("PUT", `/api/users/${alice}`, "alice", { username: "Alice" });
    assert.equal(recased.status, 200, recased.text);
    assert.equal(await usernameOf(alice), "Alice");
    assert.equal((await login("alice")).status, 200);
  });

  test("U4 two members claiming one name in different cases at once: exactly one gets it", async () => {
    for (let round = 0; round < 15; round++) {
      const a = await seed(`racer-a-${round}`);
      const b = await seed(`racer-b-${round}`);
      const target = `prize${round}`;
      const results = await Promise.all([
        call("PUT", `/api/users/${a}`, `racer-a-${round}`, { username: target }),
        call("PUT", `/api/users/${b}`, `racer-b-${round}`, { username: target.toUpperCase() }),
      ]);
      const statuses = results.map((r) => r.status).sort();
      assert.deepEqual(statuses, [200, 400], `round ${round}: ${results.map((r) => r.text).join(" | ")}`);
      const holders = (await local.query("SELECT count(*)::int n FROM users WHERE lower(username) = $1", [target])).rows[0].n;
      assert.equal(holders, 1, `round ${round}`);
    }
  });

  test("U5 a signup racing a profile edit for one name in different cases: exactly one gets it", async (t) => {
    t.mock.method(AuthService, "createAndSendVerification", async () => ({ success: true }));
    for (let round = 0; round < 15; round++) {
      const editor = await seed(`editor-${round}`);
      const target = `contested${round}`;
      const [edit, signup] = await Promise.all([
        call("PUT", `/api/users/${editor}`, `editor-${round}`, { username: target }),
        fetch(`${base()}/api/auth/signup`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": `10.8.${round}.1` },
          body: JSON.stringify({ firstName: "N", lastName: "M", username: target.toUpperCase(), email: `new${round}@example.test`, password: PASSWORD }),
        }),
      ]);
      const holders = (await local.query("SELECT count(*)::int n FROM users WHERE lower(username) = $1", [target])).rows[0].n;
      assert.equal(holders, 1, `round ${round}: edit ${edit.status}, signup ${signup.status}`);
      if (edit.status === 200) assert.equal(signup.status, 400, `round ${round}: the signup must be told the name is taken`);
      else assert.equal(edit.status, 400, `round ${round}: ${edit.text}`);
    }
  });

  test("U6 signup refuses a username that is blank once trimmed, as the profile edit does", async (t) => {
    t.mock.method(AuthService, "createAndSendVerification", async () => ({ success: true }));
    for (const [i, blank] of ["   ", "\t"].entries()) {
      const res = await fetch(`${base()}/api/auth/signup`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `10.7.0.${i + 1}` },
        body: JSON.stringify({ firstName: "N", lastName: "M", username: blank, email: `blank${i}@example.test`, password: PASSWORD }),
      });
      assert.equal(res.status, 400, `${JSON.stringify(blank)}: ${await res.text()}`);
    }
    assert.equal((await local.query("SELECT count(*)::int n FROM users WHERE btrim(username, E' \\t') = ''")).rows[0].n, 0);
  });

  test("U7 a new username may not hold invisible or control characters; an existing one is kept", async (t) => {
    t.mock.method(AuthService, "createAndSendVerification", async () => ({ success: true }));
    await seed("lookalike");
    const sneaky = ["lookalike\u200b", "look\u202ealike", "lookalike\ufe0f", "\u3164lookalike", "look\u00adalike", "look\nalike"];
    for (const [i, name] of sneaky.entries()) {
      const res = await fetch(`${base()}/api/auth/signup`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `10.6.0.${i + 1}` },
        body: JSON.stringify({ firstName: "N", lastName: "M", username: name, email: `sneaky${i}@example.test`, password: PASSWORD }),
      });
      assert.equal(res.status, 400, `signup ${JSON.stringify(name)}: ${await res.clone().text()}`);
      assert.match((await res.json()).error, /invisible or control/);
    }
    const editor = await seed("editor-u7");
    for (const name of sneaky) {
      const res = await call("PUT", `/api/users/${editor}`, "editor-u7", { username: name });
      assert.equal(res.status, 400, `edit ${JSON.stringify(name)}: ${res.text}`);
      assert.match(res.json?.message ?? "", /invisible or control/);
    }
    assert.equal(await usernameOf(editor), "editor-u7");
    assert.equal((await local.query("SELECT count(*)::int n FROM users WHERE username LIKE 'look%' AND username <> 'lookalike'")).rows[0].n, 0);

    // Ordinary letters from any script are fine.
    for (const [i, name] of ["José", "李雷", "o'neil-chef_1"].entries()) {
      const res = await call("PUT", `/api/users/${editor}`, "editor-u7", { username: name });
      assert.equal(res.status, 200, `edit ${JSON.stringify(name)} #${i}: ${res.text}`);
    }
    // A member who already holds such a name (from before this rule) can still save their profile with it.
    const legacy = await seed("legacy\u200bname");
    const saved = await call("PUT", `/api/users/${legacy}`, "legacy\u200bname", { username: "legacy\u200bname", bio: "kept" });
    assert.equal(saved.status, 200, saved.text);
    assert.equal(saved.json?.user?.bio, "kept");
  });

  test("U8 spacing, NFC and every blank-looking character: a new name cannot render like an existing one", async (t) => {
    t.mock.method(AuthService, "createAndSendVerification", async () => ({ success: true }));
    await seed("plain name");
    await seed("Jos\u00e9");
    const editor = await seed("editor-u8");
    const refused: Array<[string, RegExp]> = [
      ["plain\u00a0name", /single, ordinary spaces/],  // no-break space
      ["plain\u2009name", /single, ordinary spaces/],  // thin space
      ["plain\u3000name", /single, ordinary spaces/],  // ideographic space
      ["plain  name", /single, ordinary spaces/],       // HTML collapses the doubled space
      ["plainname\u2800", /invisible or control/],      // Braille blank, kept by trim()
      ["plain\u{13430}name", /invisible or control/],   // a format character that is not Default_Ignorable
      ["\u0301plainname", /invisible or control/],      // a combining mark with nothing to sit on
      ["Jose\u0301", /taken/],                          // "José" with a combining accent is "José"
    ];
    for (const [name, why] of refused) {
      const res = await call("PUT", `/api/users/${editor}`, "editor-u8", { username: name });
      assert.equal(res.status, 400, `edit ${JSON.stringify(name)}: ${res.text}`);
      assert.match(res.json?.message ?? "", why, JSON.stringify(name));
    }
    for (const [i, [name, why]] of refused.entries()) {
      const res = await fetch(`${base()}/api/auth/signup`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `10.5.${i}.1` },
        body: JSON.stringify({ firstName: "N", lastName: "M", username: name, email: `u8-${i}@example.test`, password: PASSWORD }),
      });
      const text = await res.text();
      assert.equal(res.status, 400, `signup ${JSON.stringify(name)}: ${text}`);
      assert.match(JSON.parse(text).error ?? "", why, JSON.stringify(name));
    }
    assert.equal(await usernameOf(editor), "editor-u8");

    // A new name is stored in NFC, so the next look-alike is caught by the same comparison.
    const renamed = await call("PUT", `/api/users/${editor}`, "editor-u8", { username: "Rene\u0301e" });
    assert.equal(renamed.status, 200, renamed.text);
    assert.equal(await usernameOf(editor), "Ren\u00e9e");
    assert.equal((await call("PUT", `/api/users/${editor}`, "editor-u8", { username: "plain name 2" })).status, 200, "one ordinary space is fine");

    // A legacy name with a trailing U+FEFF (which trim() strips) is the member's own name, not a rename to the trimmed one.
    await seed("feff");
    const legacy = await seed("feff\ufeff");
    const saved = await call("PUT", `/api/users/${legacy}`, "feff\ufeff", { username: "feff\ufeff", bio: "kept" });
    assert.equal(saved.status, 200, saved.text);
    assert.equal(await usernameOf(legacy), "feff\ufeff");
  });

  test("U9 display name and specialty: trimmed, at most 100 characters when changed, and a longer stored value is kept", async () => {
    const editor = await seed("editor-u9");
    const fieldsOf = async (id: string) =>
      (await local.query("SELECT display_name AS \"displayName\", specialty FROM users WHERE id = $1", [id])).rows[0];
    // At the limit, and trimmed.
    const ok = await call("PUT", `/api/users/${editor}`, "editor-u9", { displayName: `  ${"d".repeat(100)}  `, specialty: " Pastry " });
    assert.equal(ok.status, 200, ok.text);
    assert.deepEqual(await fieldsOf(editor), { displayName: "d".repeat(100), specialty: "Pastry" });
    // One over, each field on its own; nothing is written.
    for (const body of [{ displayName: "d".repeat(101) }, { specialty: "s".repeat(101) }, { displayName: "x".repeat(50_000) }]) {
      const res = await call("PUT", `/api/users/${editor}`, "editor-u9", { ...body, bio: "must not be saved" });
      assert.equal(res.status, 400, `${Object.keys(body)[0]} ${res.text.slice(0, 120)}`);
      assert.match(res.text, /at most 100 characters/);
    }
    assert.deepEqual(await fieldsOf(editor), { displayName: "d".repeat(100), specialty: "Pastry" });
    assert.equal((await local.query("SELECT bio FROM users WHERE id = $1", [editor])).rows[0].bio, null);
    // A member whose stored value is already longer saves their other fields, the settings page sending it back unchanged.
    const legacy = await seed("legacy-u9");
    const long = `${"L".repeat(150)} `;
    await local.query("UPDATE users SET display_name = $2, specialty = $2 WHERE id = $1", [legacy, long]);
    const kept = await call("PUT", `/api/users/${legacy}`, "legacy-u9", { displayName: long, specialty: long, bio: "kept" });
    assert.equal(kept.status, 200, kept.text);
    assert.deepEqual(await fieldsOf(legacy), { displayName: long, specialty: long });
    // ...but changing it is held to the rule.
    assert.equal((await call("PUT", `/api/users/${legacy}`, "legacy-u9", { displayName: `${long}x` })).status, 400);
  });
}
