# CHE-13 grouped insert preview (offline)

This builds on the three-direction disposable rehearsal in #1625. This is a local report, not an operator, import, migration, release instruction, or serving change. It has no network or database client, writes nothing to disk, and emits neither row identifiers nor SQL. The repository only contains synthetic tests.

Run `node --test server/scripts/che-13-grouped-insert-preview.test.mjs`.

For an offline review, pass two authorized, private JSON files:
`node server/scripts/che-13-grouped-insert-preview.mjs manifest.json snapshot.json`.

- The review-only manifest version is `chef13-grouped-insert-preview-v1`. Each ordered entry supplies a stable fact key, separate measured from/to bases, optional separately reviewed method action (null if none), explicit source/target vocabulary and nearby option controls, exact source/target identity fingerprints, and a complete directional baseline fingerprint. `ingredientCount` pins the expected size of the full roster.
- The observation version is `chef13-direction-observation-v1`. It supplies the full ingredient roster (`completeIngredientRoster: true`, literal ingredient, aliases and identity) and one complete source bucket per planned source. Source buckets contain all observed directional rows and complete relevant fields, not only existing exact matches, with `complete: true`; row order is not significant. The observation must be prepared independently via authorized read-only collection. Flags and hashes cannot prove provenance or an independently supplied snapshot's truth.
- Use the same deterministic SHA-256 helpers in this module for identity records and complete per-source direction rows. Hashes are not endorsements. Complete bucket drift, target ambiguities, signature collision, and competing exact/near forms cause batch refusal without a partial plan. Private scope-specific vocabulary is deliberately fail-closed; e.g., a distinct singular/plural catalog fork must be held rather than silently picked. Text, components, methods and variants can cause a hold; a successful preview does not assert universal equivalence. Reverse directions must stand on their own evidence.
- Do not publish private manifests, snapshots, source excerpts or identifiers. Do not use the preview output as a write payload. Any write path would require separate authorization, guarded isolated rehearsal, a fresh snapshot/provenance check, and reviewed rollback. Empty diet/allergen fields are unknown, not a safety claim.
