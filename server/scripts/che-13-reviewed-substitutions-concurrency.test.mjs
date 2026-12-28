import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";

const fixture = "postgresql://che13_fixture:fixture-only@127.0.0.1:15434/chefsire_che13_fixture";

test("reviewed substitution roster is stable only while concurrent mutations are excluded", { timeout: 20000 }, async () => {
  assert.equal(process.env.CHE13_FIXTURE_DATABASE_URL, fixture, "requires the exact disposable fixture");
  const makeClient = () => new pg.Client({
    connectionString: fixture,
    connectionTimeoutMillis: 3000,
    statement_timeout: 4000,
  });
  const a = makeClient();
  const b = makeClient();
  // Generated identifiers use only lowercase ASCII and hex. No user input.
  const table = "che13_roster_" + randomUUID().replaceAll("-", "");
  let created = false;
  const query = (c, suffix, params) => c.query(suffix.replaceAll("$table", table), params);
  const expected = [
    { id: "one", bucket: "apple", ratio: null },
    { id: "two", bucket: "apple", ratio: "existing" },
  ];
  const roster = () => query(a, "SELECT * FROM $table WHERE bucket='apple' ORDER BY id").then(r => r.rows);
  try {
    await Promise.all([a.connect(), b.connect()]);
    for (const c of [a, b]) {
      const r = await c.query("SELECT current_database() AS db, current_user AS role, pg_backend_pid() AS pid");
      assert.equal(r.rows[0].db, "chefsire_che13_fixture");
      assert.equal(r.rows[0].role, "che13_fixture");
      c.fixturePid = r.rows[0].pid;
    }
    assert.notEqual(a.fixturePid, b.fixturePid);
    await query(a, "CREATE TABLE $table (id text PRIMARY KEY, bucket text NOT NULL, ratio text)");
    created = true;
    await query(a, "INSERT INTO $table VALUES ('one','apple',NULL),('two','apple','existing'),('other','pear',NULL)");

    // Negative control: locking the existing rows doesn't protect an absent sibling.
    await a.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    assert.deepEqual((await query(a, "SELECT * FROM $table WHERE bucket='apple' ORDER BY id FOR UPDATE")).rows, expected);
    await query(b, "INSERT INTO $table VALUES ('phantom','apple',NULL)");
    assert.equal((await roster()).length, 3);
    await a.query("ROLLBACK");
    await query(b, "DELETE FROM $table WHERE id='phantom'");

    // A preexisting writer prevents immediate lock acquisition; do not wait or edit.
    await b.query("BEGIN");
    await query(b, "UPDATE $table SET ratio='stale' WHERE id='one'");
    await a.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await assert.rejects(query(a, "LOCK TABLE $table IN SHARE ROW EXCLUSIVE MODE NOWAIT"), { code: "55P03" });
    await a.query("ROLLBACK");
    await b.query("COMMIT");

    // After the preceding writer commits, verify the new snapshot, not a stale plan.
    await a.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await query(a, "LOCK TABLE $table IN SHARE ROW EXCLUSIVE MODE NOWAIT");
    assert.notDeepEqual(await roster(), expected);
    await a.query("ROLLBACK");
    assert.equal((await roster())[0].ratio, "stale");
    await query(b, "UPDATE $table SET ratio=NULL WHERE id='one'");

    // Fixture only: this is a model of the bound, not an implementation for production.
    await a.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await query(a, "LOCK TABLE $table IN SHARE ROW EXCLUSIVE MODE NOWAIT");
    assert.deepEqual(await roster(), expected);
    await b.query("SET lock_timeout = '200ms'");
    for (const mutation of [
      "INSERT INTO $table VALUES ('new','apple',NULL)",
      "DELETE FROM $table WHERE id='two'",
      "UPDATE $table SET ratio='overwrite' WHERE id='two'",
      "UPDATE $table SET bucket='apple' WHERE id='other'",
    ]) {
      await assert.rejects(query(b, mutation), { code: "55P03" });
    }
    assert.equal((await query(b, "SELECT count(*)::int AS count FROM $table")).rows[0].count, 3);
    assert.equal((await query(a, "UPDATE $table SET ratio='scoped' WHERE id='one' AND ratio IS NULL")).rowCount, 1);
    const committed = [{ ...expected[0], ratio: "scoped" }, expected[1]];
    assert.deepEqual(await roster(), committed);
    await a.query("COMMIT");
    assert.deepEqual(await roster(), committed);

    // The ordinary writer can move a sibling after the operator's transaction ends.
    assert.equal((await query(b, "UPDATE $table SET bucket='apple' WHERE id='other'")).rowCount, 1);
    assert.equal((await roster()).length, 3);
  } finally {
    // Only the randomly named table created by this test on the verified fixture.
    await Promise.allSettled([a.query("ROLLBACK"), b.query("ROLLBACK")]);
    try {
      if (created) await query(a, "DROP TABLE $table");
    } finally {
      await Promise.allSettled([a.end(), b.end()]);
    }
  }
});
