# CHE-13 three-entry operator release candidate

This stacks on the independently reviewed PostgreSQL rehearsal. This is not an automatic seed, migration, or authorization to run on Neon. Do not apply across environments or from GitHub Actions. Separate operator code and tests below leave the existing loopback-only fixture unchanged.

## Stacked CI and release gate

The repository's full Pull Request Validation workflow only auto-runs for PRs targeting `main`. Both the fixture and this stacked branch have their own exact-branch PostgreSQL jobs. No full main workflow result should be inferred from a green fixture job. Before a future authorized merge, target `main` only once dependency order is settled, require the full validation workflow for the effective base/head, verify the exact Codex review and no open blocking threads, and separately approve the specific data invocation. If the head changes, request a fresh exact-head Codex review and rerun CI. The checked main workflow also supports manual dispatch to an authenticated maintainer; none has been triggered here.

## Boundaries

Apply only the three reviewed, uniquely identified enrichment candidates. Replacements and additive formulations are out of scope. Preserve signatures, existing provenance, dietary labels, allergens and all unrelated rows. Ambiguous IDs, source differences, changed reviewed fields and duplicate or mismatched entries stop the entire transaction. Read-only planning is the default; a write needs an explicit opt-in and the matching plan/receipt from the same target. Save receipts outside the repo. Conditional inverse rollback must not clobber later edits.
