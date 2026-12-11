# CHE-13 reviewed substitutions: preview only

This pilot verifies seven kitchen substitutions from four printed pages of *The Food Substitutions Bible*, second edition. It records original and replacement quantities, compound formulations, a short independently worded note, and page provenance. It does not redistribute the private reference, seed anything, change the running app, or make dietary or allergy claims. The raw pair corpus is already loaded and should not be reseeded.

## Run the read-only report

1. From an authorized read-only or isolated database session, export one JSON object using the query below. Export the complete catalog without a SQL name filter: JavaScript NFKC normalization and whitespace collapsing may find ingredient records a simple SQL filter would omit. A partial or truncated snapshot cannot establish that something is missing.
2. Run:
   ```sh
   node --test server/scripts/preview-reviewed-substitutions.test.mjs
   node server/scripts/preview-reviewed-substitutions.mjs server/data/substitutions/che-13-reviewed-pilot.json inventory.json
   ```
3. Use the output as a human review list. This script has no network, SQL, or write path. Do not commit database exports or treat a suggested action as authority to write.

```sql
SELECT jsonb_build_object(
  'ingredients', coalesce((SELECT jsonb_agg(to_jsonb(i)) FROM substitution_ingredients i), '[]'::jsonb),
  'substitutions', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'ingredient_id', s.ingredient_id,
      'text', s.text, 'components', s.components, 'ratio', s.ratio))
    FROM substitutions s
  ), '[]'::jsonb)
) AS inventory;
```

## First read-only production check

Observed 220 substitution rows across six ingredient IDs for five exact names; no writes. The manifest identifies:

- Three potential enrichments of unmeasured matches: soy sauce for miso, almond liqueur for almond extract, and plain yogurt plus milk for buttermilk.
- Two formulations requiring human comparison: sweetened dry sherry for mirin (not plain dry sherry), and the lemon-juice-specific buttermilk formulation (existing rows include lemon-or-vinegar recipes and must not be treated as a new independent swap without comparing them).
- Two Worcestershire candidates held because the name resolves to two distinct IDs. Neither HP Sauce nor the full tamarind blend is an exact existing formulation in the snapshot; generic brown sauce and plain tamarind do not prove either source entry is present.

## Safety and promotion

- Match a full direction and all listed components. Do not assume variants, aliases, different contexts, a measured card, or an ingredient in a formula are equivalent to a vetted full replacement.
- A duplicate exact name or formulation is a hold, not approval to choose the oldest or first ID. Do not delete or coalesce current rows. A serving layer can group visibly identical cards while retaining all source records.
- Nonempty existing measurements are preserved; they require explicit comparison rather than overwriting. A future staging projection can mark a complete reviewed record as already enriched only if it preserves the same original and component amounts plus the exact pilot ID and printed-page provenance. Any free-form ratio text also requires manual reconciliation against the structured values; the preview will not mark that case a no-op. A current SQL snapshot does not claim that the target schema already stores this projection.
- Validate a future promotion workflow on an isolated copy, requiring repeat runs to be no-ops and proving that amounts, components, notes and source facts render on the right cards. No production writes until review and release gates. Missing dietary and allergy fields remain unknown.
