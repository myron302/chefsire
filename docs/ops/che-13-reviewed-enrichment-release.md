# CHE-13 three-entry operator release candidate

This stacks on the independently reviewed PostgreSQL rehearsal. This is not an automatic seed, migration, or authorization to run on Neon. Do not apply across environments or from GitHub Actions. Separate operator code and tests below leave the existing loopback-only fixture unchanged.

## Stacked CI and release gate

The repository's full Pull Request Validation workflow only auto-runs for PRs targeting `main`. Both the fixture and this stacked branch have their own exact-branch PostgreSQL jobs. No full main workflow result should be inferred from a green fixture job. Before a future authorized merge, target `main` only once dependency order is settled, require the full validation workflow for the effective base/head, verify the exact Codex review and no open blocking threads, and separately approve the specific data invocation. If the head changes, request a fresh exact-head Codex review and rerun CI. The checked main workflow also supports manual dispatch to an authenticated maintainer; none has been triggered here.

## Boundaries

Apply only the three reviewed, uniquely identified enrichment candidates. Replacements and additive formulations are out of scope. Preserve signatures, existing provenance, dietary labels, allergens and all unrelated rows. Ambiguous IDs, source differences, changed reviewed fields and duplicate or mismatched entries stop the entire transaction. Read-only planning is the default; a write needs an explicit opt-in and the matching plan/receipt from the same target. Save receipts outside the repo. Conditional inverse rollback must not clobber later edits.

## Operator runbook (not executed)

For a separately authorized target only, use the exact reviewed checkout. Confirm the target branch/endpoint, credentials for the intended read/write role and a recoverable backup or restore point before any write. Supply only the explicit `CHE13_OPERATOR_DATABASE_URL` via the operator's secret channel; the application `DATABASE_URL` is not used. Do not put credentials in a command log. Non-loopback connections require TLS certificate verification; URL options are rejected.

Keep all receipts private and outside the repository. With a new private receipt directory, no clobber and (for the first command) no write opt-in:

```sh
umask 077
set -C
node server/operator/che-13-reviewed-enrichment.mjs plan > "$RECEIPT_DIR/plan.json"
```

Verify the plan says `before`, names the independently checked target and only the three pinned IDs, and describes the exact expected before/after values. If the target identity or snapshot is ambiguous, stop. A readonly role cannot execute writes; if a separate apply role is required, rerun planning in its read-only transaction on the approved endpoint so receipts bind the same target and role.

Only after the approved operator enables writes for that one invocation (opt-in literal `three-reviewed-enrichments-only`, exact target `host:port/database@role`):

```sh
CHE13_OPERATOR_WRITE_OPT_IN=three-reviewed-enrichments-only CHE13_OPERATOR_CONFIRM_TARGET="$APPROVED_TARGET" \
  node server/operator/che-13-reviewed-enrichment.mjs apply "$RECEIPT_DIR/plan.json" > "$RECEIPT_DIR/applied.json"
node server/operator/che-13-reviewed-enrichment.mjs plan > "$RECEIPT_DIR/readback.json"
```

Both receipts must identify the same three after-states; no separate receipt is written to the database. A successful exact replay returns `changed: 0`; if the applied receipt was lost after commit, preserve the original plan and rerun the identical authorized apply into a new, unused receipt path. Never manufacture a receipt. The checksum is an integrity aid, not an authorization token; the operator derives the rows and verifies current state independently.

If an inverse is separately approved, use the applied receipt and the same target:

```sh
CHE13_OPERATOR_WRITE_OPT_IN=three-reviewed-enrichments-only CHE13_OPERATOR_CONFIRM_TARGET="$APPROVED_TARGET" \
  node server/operator/che-13-reviewed-enrichment.mjs rollback "$RECEIPT_DIR/applied.json" > "$RECEIPT_DIR/rollback.json"
node server/operator/che-13-reviewed-enrichment.mjs plan > "$RECEIPT_DIR/rollback-readback.json"
```

A later edit to any of the affected fields, duplicate target, mixed before/after state, changed signature or failed readback aborts the whole transaction. Never force an inverse. Unrelated fields remain untouched in both directions. The real PostgreSQL CI fixture exercises the same plan/apply/readback/inverse implementation without a live database connection.
