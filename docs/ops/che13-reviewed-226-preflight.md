# CHE-13 offline 226-amount preflight

This command cannot connect to a database or write catalog data. Its output is a rehearsal receipt, not an authorization, live observation, or proof of a committed change. Do not feed this scope to an older operator.

Run `node server/operator/che13-reviewed-226-preflight.mjs plan PRIVATE_MANIFEST PRIVATE_OBSERVATION` against the exact privately reviewed 226 manifest and a complete private observation. The observation object contains `sourceIds` (the 139 bucket IDs), `ingredients` (the complete projected ingredient roster: id, ingredient and aliases), and `substitutions` (all 752 pinned catalog rows across those source buckets, excluding generated created_at). Do not commit observation, manifests, exports, source documents, or credentials. New baseline or roster changes must be independently reviewed and repinned, not bypassed.

The exact byte digest rejects both older scopes. Every projected ratio is derived from the existing checker; 7 held rows are excluded. The receipt contains aggregate before/after fingerprints and counts only. It does not include raw IDs or content. A separate reviewed operator, fresh live checks and explicit owner authorization would be required for any production write.
