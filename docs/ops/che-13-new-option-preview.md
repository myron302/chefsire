# CHE-13 Missing-option review preview

This separate batch tracks two sampled missing substitutions after source and identity review. It is not an importer, write tool, release candidate, or proof of whole-book coverage. No scan, passage text, internal IDs, or opinion about a diet or allergy is included. The two separately held cases (historical U.S. cheese nomenclature and a specific whipped-topping package) remain outside the candidate manifest.

- Hazelnut liqueur → culinary hazelnut extract in a recipe, with a volume adjustment only when the recipe requires it. Spoon quantities are the source's starting range, not universal strength or beverage equivalence.
- Queijo Serpa PDO → Queijo Serra da Estrela PDO at equal weight if the recipe permits a different cheese. Their canonical names and local designations remain distinct. If the Serpa source is absent, the tool emits only an identity review suggestion, not a data-creation payload.

To test:
```sh
node --test server/scripts/preview-new-substitution-options.test.mjs
```

To run the preview against a separately authorized read-only catalog snapshot:
```sh
node server/scripts/preview-new-substitution-options.mjs < /path/to/private-catalog-snapshot.json
```

Required snapshot shape:
```json
{
  "complete": true,
  "scope": "complete_identity_and_directional_formulation_snapshot",
  "ingredients": [
    {
      "name": "Hazelnut liqueur",
      "aliases": [],
      "options": [{"text": "Walnut liqueur", "components": ["Walnut liqueur"]}]
    }
  ]
}
```

The example is synthetic. For a meaningful preview, collect all relevant source **and** replacement identity candidates, aliases, and forward/reverse directional options, not a search page or top-N slice. Component names are labels only. The tool checks shape and an explicit scope attestation; it cannot independently prove the capture is complete. Never include database URLs, credentials, or identifiers in the snapshot. Keep derived catalog captures private. Malformed, blank, and partial input returns HOLD. “REVIEW_NEW_DIRECTIONAL_OPTION” is a human-review candidate only, not a uniqueness or equivalence attestation. Exact or near existing options (including aliases of resolved canonical snapshot ingredients), a near/alias-only identity, duplicate identities, and known reverse options are surfaced as HOLD, with no changes. Short lexical matching is deliberately conservative and not an exhaustive alias resolver.

No script/package hooks, database clients, network reads, schema changes, or live-serving imports are introduced. Any later application must be independently designed, reviewed, and separately authorized.
