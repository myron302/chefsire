# CHE-13: 27-row amount-only rehearsal

The checkpoint prepares and rehearses one reviewed amount-only batch. No application startup,
deployment hook, production database client, or apply command exists here. The PostgreSQL test uses
synthetic data, hard-coded loopback credentials, temporary tables and no hosted database secrets.

1. In a private workspace, retain the reviewed manifest and the complete ingredients / affected
   directional options snapshot separately. The preflight trusts the uploader’s explicit completeness
   declaration; against a database, that declaration must come from a complete, consistent read.
2. Take both independently reviewed SHA-256 pins from the approved review record: exact file bytes
   and the canonical review hash from the existing offline preview. Do not calculate new pins from
   unexplained input at execution time. Supply both explicitly:

   ```sh
   node server/scripts/prepare-che13-amount-batch.mjs \
     <private-manifest.json> <private-snapshot.json> <exact-file-sha256> <canonical-review-sha256>
   ```

3. On success the CLI prints only the count and the two supplied digest identifiers. An eligible result
   means every existing exact directional row was reviewed for the proposed amount; it does not
   authorize changes or mean the database was updated. The plan returned from the API contains
   private row identifiers and must stay private. No inserts, aliases, components, method, tags,
   or reverse direction are added. If a row is missing, changed or ambiguous, stop the whole batch.
4. The PostgreSQL rehearsal proves transactional #1622-style guards on all 27 synthetic rows:
   fail-closed stale and mixed states, failure on write 27 rolling back the first 26, full readback
   and safe repeated inverse. The real Cook route is checked on count, volume and weight samples.
   A future live change requires its own reviewed exact target and permission; this checkpoint
   supplies neither and cannot perform it.
