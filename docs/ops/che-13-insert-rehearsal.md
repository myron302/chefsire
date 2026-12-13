# CHE-13 directional insert rehearsal (not a rollout)

This is a disposable fixture only. It uses test-generated IDs and controls and never copies the private source packet, raw reference, or production catalog. It adds no runtime module, database schema or seed change, deploy step, or production-capable writer.

The three independent fixture cases rehearse:
- Meyer lemon → lime using whole-fruit count, not juice or zest.
- Rice bran → oat bran using measured volume, not a weight or grain-to-flour conversion.
- Swedish light syrup → light corn syrup using the light formulation, not generic or dark syrup.

The single explicitly configured loopback PostgreSQL 17 service must match the fixed test database and role. The test also refuses an app database environment variable. Every table created is temporary, all writes are explicitly `pg_temp` scoped, and the rehearsal logic is neither exported nor loaded by the site. The real Cook HTTP handler is injected with the same disposable session and listens on loopback only. The dedicated CI job is a test, not a deployment.

The fixture proves both canonical ingredient identities must already be present, rejects same-direction duplicates or competing reviewed-near labels, unrelated rows and all ingredient identities are untouched, replay is a no-op, and a third-row failure rolls back the earlier two. Cook HTTP assertions check direction, typed measured quantities/components and display ratio, preparation caveats, no inferred dietary/allergen tags, and no automatic reverse group entry. Related results remain separate and do not turn one direction into the other. Success is rehearsal evidence, never permission for live writes, membership or safety claims, or automatic acceptance of other recipe substitutions.
