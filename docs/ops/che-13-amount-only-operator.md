# CHE-13 reviewed two-ratio staging operator

This is **not** a seed or deployment step. Routine deploys never invoke it. It imports only the pinned `che-13-amount-only-next-batch.json` and is separate from the three-row #1620 operator. The site already reads the conventional `substitutions.ratio` field; this implements no browser/API change. Do not automatically import or add new substitution rows.

1. After a separate owner approval, choose the explicit database/role/host through the authorized run environment and keep its password out of commands, comments and receipts. Use the dedicated environment variable `CHE13_AMOUNT_DATABASE_URL`; the operator does not read the ordinary app URL. Every non-loopback connection uses verified TLS.
2. `node server/operator/che-13-amount-only.mjs plan > plan.json` opens a read-only transaction and stages the two exact directional candidates. Review both amounts, the exact target, identities and status. Any hold, ambiguity, changed ratio or mixed state stops work. Store receipts privately.
3. Only under separate authorization set `CHE13_AMOUNT_WRITE_OPT_IN=che13-two-amounts-v1` and `CHE13_AMOUNT_CONFIRM_TARGET` to the exact `host:port/database@role`, then `node server/operator/che-13-amount-only.mjs apply plan.json > applied.json`. The receipt is a drift check, not an authorization token. Check that it reports exactly two changes (or a verified retry no-op) and that the existing API emits the new ratio strings.
4. For an approved inverse use the same explicit guards and `node server/operator/che-13-amount-only.mjs rollback applied.json`. It only restores the same blank ratios if every row and non-ratio field still matches. Never force a stale receipt.

The dedicated disposable CI fixture exercises no-op retry, rejection of ambiguity/stale states/receipt and both directions of the transaction. It is never pointed at a hosted database. No live writes were made to prepare this runbook.
