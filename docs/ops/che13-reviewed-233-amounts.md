# CHE-13: one reviewed 233-amount release

This command covers one existing, private 233-entry amount-only manifest. The candidate executable
pins its exact file bytes and its separate canonical review hash. It accepts no replacement batch,
SQL, inserts, or approval from an environment toggle alone. The application never imports it and
no deployment hook or GitHub workflow runs the real manifest. Merge and production execution are
separate decisions. Keep the manifest, reviewed source, endpoint credentials and receipts private.

## Plan and separate authorization

Use a reviewed release checkout and a suitably authorized operator host with TLS connectivity to
the exact Neon endpoint. Create a private work area (for example, set `umask 077`). Supply
`CHE13_233_DATABASE_URL` securely; unset the application `DATABASE_URL`. Do not put credentials
on the command line or into GitHub. The command defaults to an isolated, repeatable-read, read-only
transaction; the explicit form is:

```sh
node server/operator/che13-reviewed-233-amounts.mjs plan "$private_manifest" > "$private_plan"
```

Verify the intended host:port/database@role and review both digest identifiers against the original
review record. A before-plan with 233 entries, exact target, review digest and matching scope is
required for apply. The hash is comparison evidence, not a signature or authority; keep the original
plan and confirm the release separately. Unknown stages, incomplete directions, collisions, edits,
or unexpected table behaviors are hard stops. Do not regenerate the plan just to bypass a mismatch.

## Apply only after approval

Set `CHE13_233_WRITE_OPT_IN=che13-reviewed-233-amounts-v1`,
`CHE13_233_CONFIRM_TARGET` to the exact host:port/database@role and
`CHE13_233_CONFIRM_MANIFEST_SHA` to the approved file digest. Apply manually with:

```sh
node server/operator/che13-reviewed-233-amounts.mjs apply "$private_manifest" "$private_plan" > "$private_applied"
```

Each update compares the reviewed row ID, source, signature, signature hash and blank before amount.
The full catalog identity roster and all complete directional rows in scope are re-read and compared
before committing. Exactly 233 fields may change, or an exact replay with the original plan is a no-op.
Any mixed status or unexpected value aborts the whole batch. Re-run read-only plan against the same
endpoint to independently confirm `after` and the same scope digest, then sample live Cook results.

Preserve the original applied receipt (`changed: 233`) even if a later rerun is a no-op. The documented
inverse uses that receipt and the same endpoint/opt-in guards:

```sh
node server/operator/che13-reviewed-233-amounts.mjs rollback "$private_manifest" "$private_applied" > "$private_inverse"
```

Rollback restores only the original blank ratios, refuses later edits, and checks complete readback.
Repeating the inverse with the same original receipt on an exact before state is a no-op.
If commit outcome is uncertain, do not retry blindly; obtain a fresh read-only receipt, compare the
state and scope against the original plan and reconcile before any further write.

## What CI proves

CI refuses synthetic input with the unchanged command before opening a connection. It then substitutes
just the two data pins in a transient test copy loaded against disposable loopback PostgreSQL 17.
No actual manifest, production DNS or credentials are available to CI. Tests cover complete scope,
collision, stale state, wrong endpoint/receipt, RLS rejection, the 233rd write failing atomically,
all affected and unaffected row fields, original-receipt inverse, and repeated no-ops. It also makes loopback HTTP requests through the Cook handler to verify representative amounts across all three partitions; it does not call the live site. This workflow grants no
production authorization and does not verify live reachability.
