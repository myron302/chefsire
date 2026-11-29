/**
 * `finished_at` must order with the critical section, not with transaction start.
 *
 * `wedding-vendor-claims.postgres.test.ts` has a race test that fired a newer and an older release import
 * concurrently and asserted the directory ends on the newer one. It did -- and the test still failed about
 * one run in a hundred, on a *different* assertion: the most recent `finished_at` came back as the OLDER
 * release.
 *
 * The cause is not a race in the import logic, which is correct: `importOpenVendors` serializes per source
 * with `pg_advisory_xact_lock` and its "never go backwards" guard orders by `release DESC`, comparing release
 * NAMES rather than timestamps. The cause was that `finished_at` was written with `NOW()`, and **`NOW()` is
 * transaction start time in PostgreSQL.** The UPDATE sits at the end of the serialized section, so a
 * transaction that started earlier and acquired the lock later stamped an earlier `finished_at` than the
 * import that had already run.
 *
 * This test holds that mechanism down deterministically. It drives the lock-and-stamp pattern directly rather
 * than through `importOpenVendors`, because forcing the adverse interleaving through that function would mean
 * injecting a delay into production code: the ordering of "transaction start" against "lock acquisition" is
 * precisely what cannot be controlled from outside it. What it guards is the property the production UPDATE
 * relies on, and it fails if `clock_timestamp()` is changed back to `NOW()`.
 */
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, connectLocalPg } from "../test-support/authz-pg-harness";
import { parseLocalTestDatabaseUrl } from "../test-support/local-test-database";

if (!PG_URL) {
  test("vendor import finished_at ordering (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  // `connectLocalPg` is what redirects the app's own `db` at this local PostgreSQL. Without it
  // `importOpenVendors` reaches for the serverless driver and the test dies on
  // "Received network error or non-101 status code", which looks nothing like the assertion it was meant to
  // make -- another instance of a test failing for a reason unrelated to its subject.
  const local = await connectLocalPg();
  // A second, independent pool: the concurrency test below needs two sessions whose transactions it controls,
  // which it cannot do through a pool that the application is also using.
  const pool = new pg.Pool({ ...parseLocalTestDatabaseUrl(PG_URL), max: 4 });
  test.after(async () => { await pool.end(); await local.end(); });

  /**
   * THE DETERMINISTIC GUARD ON THE PRODUCTION LINE, and the reason it works is worth stating.
   *
   * `wedding_vendor_imports.started_at` defaults to `NOW()`, and the row is INSERTed in the same transaction
   * that later stamps `finished_at`. So with `NOW()` the two columns hold the *identical* value -- one
   * transaction, one transaction-start time -- while with `clock_timestamp()` the finish is strictly later by
   * however long the import actually took.
   *
   * That makes "finished_at > started_at" a deterministic test of the production statement: it passes with
   * `clock_timestamp()` on every run and fails on every run if someone puts `NOW()` back. The concurrency
   * test below cannot do that -- the interleaving it needs is exactly what cannot be forced through
   * `importOpenVendors` from outside -- so this is the assertion that makes the change falsifiable, and the
   * one below is what explains WHY the change was needed.
   */
  test("an import's finished_at is strictly later than its started_at, not equal to it", async () => {
    const { importOpenVendors } = await import("./wedding-vendor-import");
    const { ensureWeddingVendorListingsTable } = await import("../routes/wedding-vendor-listings");
    const schema = await import("../../shared/schema");
    const { ddl } = await import("../test-support/authz-pg-harness");
    await local.query(`DROP TABLE IF EXISTS wedding_vendor_imports, wedding_vendor_listings, users CASCADE`);
    // The listings table references users, so that has to exist first -- built from the real schema rather
    // than stubbed, the same way every other suite here does it.
    await local.query(ddl(schema.users, "users", ", UNIQUE (username), UNIQUE (email)"));
    // `importOpenVendors` creates its own marker table but not the listings table it writes into, so the
    // suite has to build that the way the application does. Without it the import throws
    // `relation "wedding_vendor_listings" does not exist` and the assertion below never runs.
    await ensureWeddingVendorListingsTable();

    const result = await importOpenVendors({
      source: "finished-at-probe",
      release: "p1",
      listings: [
        { source_id: "x1", business_name: "Probe Florist", city: "Avon", state: "CT" },
        { source_id: "x2", business_name: "Probe Caterer", city: "Avon", state: "CT" },
      ],
    });
    assert.equal(result.imported, true, "fixture precondition: the probe import must have run");

    const row = (await local.query(
      `SELECT started_at, finished_at FROM wedding_vendor_imports WHERE source = 'finished-at-probe' AND release = 'p1'`,
    )).rows[0];
    assert.ok(row, "the import marker row must exist");
    assert.ok(row.finished_at, "finished_at must be set once the import completed");

    assert.ok(
      new Date(row.finished_at).getTime() > new Date(row.started_at).getTime(),
      `finished_at must be strictly after started_at; equal values mean the statement is using NOW(), which ` +
      `is transaction start time (started_at=${row.started_at}, finished_at=${row.finished_at})`,
    );
  });

  const LOCK = "wedding_vendor_import:finished_at_ordering_test";

  /**
   * One import's shape: start a transaction, fix its NOW(), wait, take the serializing lock, stamp both
   * timestamp functions, commit. `startDelayMs` and `lockDelayMs` are what let the test choose an
   * interleaving where transaction-start order and critical-section order DISAGREE.
   */
  const stampUnderLock = async (tag: string, startDelayMs: number, lockDelayMs: number) => {
    const c = await pool.connect();
    try {
      await new Promise((r) => setTimeout(r, startDelayMs));
      await c.query("BEGIN");
      await c.query("SELECT now()");
      await new Promise((r) => setTimeout(r, lockDelayMs));
      await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [LOCK]);
      await c.query(
        `INSERT INTO vendor_import_stamp_probe (tag, now_ts, clock_ts) VALUES ($1, NOW(), clock_timestamp())`,
        [tag],
      );
      await new Promise((r) => setTimeout(r, 60));
      await c.query("COMMIT");
    } finally {
      c.release();
    }
  };

  test("the newer release stamps the later finished_at even when its transaction started first", async () => {
    await pool.query(`DROP TABLE IF EXISTS vendor_import_stamp_probe`);
    await pool.query(`CREATE TABLE vendor_import_stamp_probe (tag text, now_ts timestamptz, clock_ts timestamptz)`);
    try {
      // The adverse interleaving: "newer" starts FIRST, then waits, so "older" takes the lock FIRST and
      // therefore runs first inside the critical section. Transaction-start order and critical-section order
      // now disagree, which is the condition the CI failure happened under.
      await Promise.all([stampUnderLock("r5-newer", 0, 150), stampUnderLock("r4-older", 40, 0)]);

      const sectionOrder = (await pool.query(
        `SELECT tag FROM vendor_import_stamp_probe ORDER BY clock_ts`,
      )).rows.map((r: any) => r.tag);
      assert.deepEqual(
        sectionOrder, ["r4-older", "r5-newer"],
        "fixture precondition: the older import must have run FIRST inside the lock, or this proves nothing",
      );

      // What the production column does now. clock_timestamp() is the wall clock at statement execution, so
      // it orders with the critical section: the import that ran second stamped the later value.
      const latestByClock = (await pool.query(
        `SELECT tag FROM vendor_import_stamp_probe ORDER BY clock_ts DESC LIMIT 1`,
      )).rows[0].tag;
      assert.equal(
        latestByClock, "r5-newer",
        "clock_timestamp() must order with the critical section -- this is what finished_at now uses",
      );

      // And the demonstration that the old implementation could not have ordered correctly. This is not a
      // test of production code; it is the evidence that the assertion above is load-bearing, because a
      // mutation back to NOW() has a value here that is provably wrong rather than merely untested.
      const latestByNow = (await pool.query(
        `SELECT tag FROM vendor_import_stamp_probe ORDER BY now_ts DESC LIMIT 1`,
      )).rows[0].tag;
      assert.equal(
        latestByNow, "r4-older",
        "NOW() is transaction start time, so under this interleaving it names the import that ran FIRST -- " +
        "if this ever stops holding, the deterministic reproduction of the original flake has been lost and " +
        "the comment in wedding-vendor-import.ts needs revisiting",
      );
    } finally {
      await pool.query(`DROP TABLE IF EXISTS vendor_import_stamp_probe`).catch(() => undefined);
    }
  });
}
