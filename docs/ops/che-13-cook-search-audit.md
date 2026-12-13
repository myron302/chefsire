# CHE-13: Cook search intent regression audit

Tested 32 public GETs against the live cook view after the Egg plural release, with no authentication, writes, or data changes. Run the same bounded set after deployment:

```sh
node server/scripts/audit-cook-substitution-search.mjs --live
```

The runner issues only 32 GETs, at most three concurrently, with 15-second timeouts. No requests without `--live`. It reports direct/related counts, suggestion, and status without record IDs or full results. An audit exit 1 flags a behavioral difference to investigate, not a whole-catalog coverage estimate. Legitimate catalog changes can alter counts or the identity returned when a new exact label is present.

## Live before-fix checkpoint

31/32 HTTP 200; the remaining 400 was the intentional unknown-diet rejection. Eight source-intent variations returned no direct results even though a same-ingredient spelling had direct options (public API + read-only catalog corroboration where needed):

| Search input | Direct / related / suggestion | Confirmed matching spelling (direct) |
|---|---|---|
| brown-sugar | 0 / 0 / none | brown sugar (24) |
| all-purpose flour | 0 / 5 / none | all purpose flour (24) |
| chicken breasts | 0 / 0 / chicken breast | chicken breast (24) |
| tomatoes | 0 / 24 / none | tomato (24) |
| scallions | 0 / 1 / scallion | scallion (24) |
| green onions | 0 / 1 / green onion | green onion (24) |
| bicarbonate of soda | 0 / 0 / none | baking soda (17; [PubChem synonym record](https://pubchem.ncbi.nlm.nih.gov/substance/134974257)) |
| confectioner's sugar | 0 / 1 / none | confectioners sugar (19) |

Controls: egg and eggs each found 24 direct Egg rows (bounded result counts, not catalog totals); a mixed-case, multispaced almond-extract query found direct rows; salted and unsalted butter remained separate, as did cilantro vs. coriander, scallion vs. green onion, and corn starch vs. cornstarch. Egg tagged Vegan returned exactly four direct rows in the sample; combining Vegan and Gluten-free returned zero. Brown sugar returned ordinary direct rows and zero Vegan-tagged direct rows, a data/tagging gap rather than a missing ingredient. A deliberate nonsense term returned no identity/results; the misspelling `butermilk` suggested Buttermilk without silently remapping it. Variant-only unrelated results are never direct results.

## Release policy

Explicit same-ingredient input spellings may fall back only when there is no exact source label. No global stemming, guessed component equivalence, qualifier dropping, or dietary inference. Related rows remain a separate section; when a reviewed alias is actually used, the related lookup can use both spellings. Existing substitutions, diet tags, aliases, and allergen metadata are unchanged. The fixture suite separately checks exact precedence when individual variant inputs become real distinct catalog rows.
