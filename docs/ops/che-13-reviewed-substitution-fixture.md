# CHE-13 guarded PostgreSQL rehearsal

This stacks on the reviewed pilot. The command has **no production mode**. It reads only `CHE13_FIXTURE_DATABASE_URL`, requires a connection to 127.0.0.1 on the vetted fixture role/database, verifies a fixture marker, and addresses fixture schema tables exclusively. CI starts a clean PostgreSQL service and exercises the command. No database exports, secrets, or private PDF are needed.

- Preview uses an explicit read-only transaction. Apply is a separate explicit opt-in and requires 1–3 reviewed entry IDs.
- Exact directional identity requires one NFKC/whitespace-normalized ingredient ID and exactly one matching replacement row with the audited text, context, signature, and hash. Scoped expected preimage includes ratio, components, preparation and provenance. A different curated value is never overwritten.
- The batch is locked and transactional. One conflict aborts the entire batch. An exact replay of the persisted fields is a no-op. Unrelated fields and existing source evidence remain unchanged.
- Only miso → soy sauce, almond extract → almond liqueur, and buttermilk → yogurt and milk are eligible enrichment candidates. Mirin and Worcestershire compounds, HP Sauce, and lemon-acidified milk are *held*, not automatic inserts. A later explicitly approved additive plan must prove uniqueness and nonoverlap before any separately approved production migration or invocation.
- Do not point this at Neon or the running application. The rehearsal does not authorize production writes, deployment, or changed classifications.

A fresh disposable service can run the same test locally:

```sh
CHE13_FIXTURE_DATABASE_URL='postgresql://che13_fixture:fixture-only@127.0.0.1:55434/chefsire_che13_fixture' \
  node --test server/scripts/apply-reviewed-substitutions.fixture.test.mjs
```

The test deliberately fails if there is no fixture URL or the fixture schema already exists; do not reuse a previous test database. The CI service is ephemeral.
