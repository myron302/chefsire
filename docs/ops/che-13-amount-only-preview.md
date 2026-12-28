# CHE-13 two-amount review-only batch

This independent candidate batch does not alter the earlier three-entry release or the substitutions feature. It records only two reviewed quantities from David Joachim's *The Food Substitutions Bible*, second edition, and no book prose or PDF. It does not propose adding missing options.

| Direct replacement | Reviewed fact | Printed page |
| --- | --- | --- |
| Ripe bael fruit → ripe mangosteen segments | 1 cup for 1 cup, explicitly ripe fruit | 43 |
| Onion powder → onion flakes | 1 tablespoon flakes for 1 teaspoon powder | 383 |

Read-only review found one normalized ingredient ID and one matching current row for each, with the ratio exactly empty. There are two substitution rows for the bael ingredient and 22 for onion powder; other rows are not in scope. No live row IDs are in this branch. Onion's stored singular label stays unchanged: the factual quantity uses the source's ordinary plural. Neither dietary tags, allergens, prep, provenance, signatures, names, nor components are updated or inferred.

The preview loads only local JSON, holds ambiguous IDs/labels or changed old data, and prints a hypothetical ratio-only proposal. It has no DB connection or write mode. Pass a complete unfiltered catalog snapshot from authorized read-only access with `ingredients` objects containing `id, ingredient` and `substitutions` objects containing `id, ingredient_id, text, signature, signature_hash, context, ratio, components, method, provenance`, plus `completeSnapshot: true` as an operator assertion after completeness is checked. Do not commit or upload a live snapshot. Incomplete or truncated extracts cannot prove uniqueness; an empty string, null, and whitespace are not interchangeable.

```sh
node --test server/scripts/preview-che13-amount-only.test.mjs
node server/scripts/preview-che13-amount-only.mjs /path/to/local-inventory.json
```

If eventually promoted under separate authorization, reverify exact before-values and keep this batch separate from any insertion or other enrichment operation.
