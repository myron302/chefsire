import { fingerprint } from "../scripts/che-13-grouped-insert-preview.mjs";
import { planChe13FollowOn185, assertChe13FollowOnObservation } from "./plan-che13-followon-185.mjs";

const need = (ok, why) => { if (!ok) throw new Error(why); };
const columns = ["id", "ingredient_id", "text", "signature", "signature_hash", "ratio", "context",
  "components", "method", "provenance", "diet_tags", "allergen_flags", "variants"];
const select = (raw, keys) => Object.fromEntries(keys.map((k) => [k, raw[k]]));
const sameKeys = (raw, known) => Object.keys(raw).every((k) => known.includes(k));
const ready = new Set(["plan", "apply"]);

async function guard(client) {
  const { rows } = await client.query(`
    SELECT c.relname AS name, c.relkind::text AS kind, c.relrowsecurity AS rls,
      EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) AS trigger_exists,
      EXISTS (SELECT 1 FROM pg_catalog.pg_rewrite r WHERE r.ev_class=c.oid) AS rule_exists,
      EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhparent=c.oid OR i.inhrelid=c.oid) AS inherited,
      EXISTS (SELECT 1 FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_attribute a
        ON a.attrelid=k.confrelid AND a.attnum=ANY(k.confkey)
        WHERE k.contype='f' AND k.confrelid=c.oid AND a.attname='ratio') AS ratio_referenced
    FROM pg_catalog.pg_class c INNER JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN ('substitution_ingredients','substitutions')`);
  need(rows.length === 2 && rows.every((r) => r.kind === "r" && !r.rls && !r.trigger_exists &&
    !r.rule_exists && !r.inherited && !r.ratio_referenced), "unexpected table behavior");
}

async function observe(client, sourceIds) {
  const ingCols = ["id", "ingredient", "aliases"];
  const ri = (await client.query("SELECT to_jsonb(i) AS data FROM public.substitution_ingredients i ORDER BY i.id")).rows;
  const rs = (await client.query(
    "SELECT to_jsonb(s) AS data FROM public.substitutions s WHERE ingredient_id=ANY($1::text[]) ORDER BY id", [sourceIds],
  )).rows;
  const b = new Map(sourceIds.map((sourceId) => [sourceId, { sourceId, complete: true, rows: [] }]));
  for (const { data } of rs) {
    need(sameKeys(data, [...columns, "created_at"]) && columns.every((k) => Object.hasOwn(data,k)) &&
      b.has(data.ingredient_id), "unrecognized substitution storage shape");
    b.get(data.ingredient_id).rows.push(select(data, columns));
  }
  const ingredients = ri.map(({ data }) => {
    need(sameKeys(data, [...ingCols, "group", "pantry_area", "notes", "source", "created_at"]) && ingCols.every((k) => Object.hasOwn(data,k)),
      "unrecognized ingredient roster shape");
    return select(data, ingCols);
  });
  // Keep an independent digest of all captured physical values, including ignored display metadata.
  return {
    logical: { completeIngredientRoster: true, ingredients, buckets: [...b.values()] },
    physical: { ingredients: ri.map((r) => r.data), rows: rs.map((r) => r.data) },
  };
}

const receiptVersion = "chef13-followon-185-transaction-v2";
const hexSha = (x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
const scopeId = (x) => typeof x === "string" && x.length > 0 && x.length <= 128;
const unique = (xs) => new Set(xs).size === xs.length;
const idOrder = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

function normalizedRecoveryState(physical, newIds) {
  return {
    ingredients: [...physical.ingredients].sort(idOrder),
    rows: physical.rows.map((row) => {
      if (!newIds.has(row.id)) return row;
      // Only new rows have a timestamp not knowable when the plan is saved.
      const { created_at: _generated, ...known } = row;
      return known;
    }).sort(idOrder),
  };
}

function validNewTimestamps(rows, newIds) {
  const inserted = rows.filter((r) => newIds.has(r.id));
  return inserted.length === newIds.size &&
    inserted.every((r) => typeof r.created_at === "string" && Number.isFinite(Date.parse(r.created_at)));
}

function receipt(identity, plan, state, sourceIds) {
  const newIds = new Set(plan.inserts.map((r) => r.id));
  const updates = new Map(plan.updates.map((r) => [r.id, r.ratio]));
  const physicalAfter = {
    ingredients: state.physical.ingredients,
    rows: [...state.physical.rows.map((row) => updates.has(row.id) ? { ...row, ratio: updates.get(row.id) } : row), ...plan.inserts],
  };
  const detail = { version: receiptVersion, kind: "plan", identity,
    inputSha: plan.inputSha, beforeSha: plan.beforeSha, afterSha: plan.afterSha,
    physicalBeforeSha: fingerprint(normalizedRecoveryState(state.physical, new Set())),
    expectedPhysicalAfterSha: fingerprint(normalizedRecoveryState(physicalAfter, newIds)),
    sources: [...sourceIds].sort(), insertIds: [...newIds].sort(),
    amounts: plan.updates.length, inserts: plan.inserts.length };
  return { ...detail, receiptSha: fingerprint(detail) };
}

async function verifyFixtureIdentity(client, identity) {
  const connection = (await client.query(
    "SELECT current_database() AS database, current_user AS role, current_setting('chefsire.followon_fixture', true) AS fixture_marker",
  )).rows[0];
  const embedded = connection?.database === "template1" && connection.role === "postgres";
  const dedicated = connection?.database === "chefsire_che13_followon_ci" && connection.role === "che13_followon_ci";
  need((embedded || dedicated) && connection.fixture_marker === "isolated-che13-185" &&
    connection.database === identity?.database && connection.role === identity.role, "wrong fixture database identity");
}

function verifyPersistedReceipt(receipt, separatelyPinnedSha) {
  need(receipt && typeof receipt === "object" && !Array.isArray(receipt), "missing plan receipt");
  const { receiptSha, ...detail } = receipt;
  need(hexSha(separatelyPinnedSha) && receiptSha === separatelyPinnedSha && fingerprint(detail) === receiptSha &&
    detail.version === receiptVersion && detail.kind === "plan" && detail.amounts === 60 && detail.inserts === 125 &&
    [detail.inputSha, detail.beforeSha, detail.afterSha, detail.physicalBeforeSha, detail.expectedPhysicalAfterSha].every(hexSha) &&
    Array.isArray(detail.sources) && detail.sources.length > 0 && detail.sources.length <= 300 &&
    detail.sources.every(scopeId) && unique(detail.sources) &&
    Array.isArray(detail.insertIds) && detail.insertIds.length === 125 && unique(detail.insertIds) &&
    detail.insertIds.every((id) => typeof id === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-8[a-f0-9]{3}-[a-f0-9]{12}$/.test(id)),
    "invalid or unpinned plan receipt");
}

function logicalDigestMatches(state, expected) {
  try { assertChe13FollowOnObservation(state.logical, expected); return true; }
  catch { return false; }
}

/**
 * Classifies observable fixture state after an uncertain COMMIT. The caller must
 * supply an independent connection to the same authenticated fixture target and
 * a receipt SHA saved separately before applying. This does not authorize a retry
 * or prove which actor reached the observed state. Never call with production.
 */
export async function inspectChe13FollowOnRecovery(client, approved, separatelyPinnedSha) {
  verifyPersistedReceipt(approved, separatelyPinnedSha);
  // A read-only transaction gives observation and global ID checks one snapshot.
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await client.query("SET LOCAL statement_timeout='12s'");
    await client.query("SET LOCAL row_security=off");
    await verifyFixtureIdentity(client, approved.identity);
    await guard(client);
    const state = await observe(client, approved.sources);
    const global = (await client.query(
      "SELECT id, ingredient_id FROM public.substitutions WHERE id=ANY($1::text[]) ORDER BY id", [approved.insertIds],
    )).rows;
    const newIds = new Set(approved.insertIds);
    const outcome =
      global.length === 0 && logicalDigestMatches(state, approved.beforeSha) &&
        fingerprint(normalizedRecoveryState(state.physical, new Set())) === approved.physicalBeforeSha
        ? "exact-before"
        : global.length === approved.inserts && validNewTimestamps(state.physical.rows, newIds) &&
          logicalDigestMatches(state, approved.afterSha) &&
          fingerprint(normalizedRecoveryState(state.physical, newIds)) === approved.expectedPhysicalAfterSha
          ? "exact-after" : "different-or-incomplete";
    return { outcome, planReceiptSha: separatelyPinnedSha, automaticRetryPermitted: false };
  } finally {
    await client.query("ROLLBACK");
  }
}

async function writeMixed(client, plan) {
  for (const row of plan.updates) {
    const r = await client.query(
      "UPDATE public.substitutions SET ratio=$1 WHERE id=$2 AND ingredient_id=$3 AND signature_hash=$4 AND ratio='' RETURNING id",
      [row.ratio, row.id, row.ingredientId, row.signatureHash]);
    need(r.rows.length === 1 && r.rows[0].id === row.id, "exact ratio update did not affect one row");
  }
  for (const row of plan.inserts) {
    const r = await client.query(
      "INSERT INTO public.substitutions (" + columns.join(",") +
      ") VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb) RETURNING id",
      [...columns.slice(0,7).map((key) => row[key]), ...columns.slice(7).map((key) => JSON.stringify(row[key]))]);
    need(r.rows.length === 1 && r.rows[0].id === row.id, "one expected insert did not persist");
  }
}

/**
 * Fixture-tested transaction core. No connection factory, credentials, CLI, or application imports.
 * Transport authentication, explicit target pinning/opt-in, receipt persistence, and fresh after-commit
 * verification must be enforced by a separately reviewed caller. Do not use with production here.
 */
export async function runChe13FollowOnTransaction(client, mode, scope, expected) {
  need(ready.has(mode), "unsupported transaction mode");
  const { prerequisiteBytes, followOnBytes, prerequisiteSources, followOnSources, identity } = scope;
  const sourceIds = [...new Set([...prerequisiteSources, ...followOnSources])];
  need(sourceIds.length > 0 && sourceIds.length <= 300 && sourceIds.every(scopeId), "invalid fixture scope");
  const readOnly = mode === "plan";
  let inTransaction = false, commitSent = false;
  try {
    if (!readOnly) await verifyFixtureIdentity(client, identity);
    await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE " + (readOnly ? "READ ONLY" : "READ WRITE"));
    inTransaction = true;
    await client.query("SET LOCAL lock_timeout='2s'");
    await client.query("SET LOCAL statement_timeout='12s'");
    await client.query("SET LOCAL row_security=off");
    if (!readOnly) await client.query("LOCK TABLE public.substitution_ingredients, public.substitutions IN SHARE ROW EXCLUSIVE MODE");
    await verifyFixtureIdentity(client, identity);
    await guard(client);
    const before = await observe(client, sourceIds);
    const plan = planChe13FollowOn185(prerequisiteBytes, followOnBytes, before.logical, prerequisiteSources, followOnSources);
    const ids = plan.inserts.map((x) => x.id);
    need((await client.query("SELECT id FROM public.substitutions WHERE id=ANY($1::text[]) LIMIT 1", [ids])).rows.length === 0,
      "deterministic insert identity already exists");
    const approved = receipt(identity, plan, before, sourceIds);
    if (readOnly) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return approved;
    }
    need(expected && fingerprint(expected) === fingerprint(approved), "apply requires the exact current plan receipt");
    await writeMixed(client, plan);
    const after = await observe(client, sourceIds);
    assertChe13FollowOnObservation(after.logical, plan.afterSha);
    need(fingerprint(after.physical.ingredients) === fingerprint(before.physical.ingredients), "physical roster changed");
    const afterRows = new Map(after.physical.rows.map((row) => [row.id, row]));
    const updates = new Map(plan.updates.map((row) => [row.id, row.ratio]));
    for (const row of before.physical.rows) {
      need(afterRows.has(row.id) && fingerprint(afterRows.get(row.id)) === fingerprint(updates.has(row.id) ? { ...row, ratio: updates.get(row.id) } : row),
        "physical pre-existing row changed unexpectedly");
    }
    const newIds = new Set(ids);
    need(validNewTimestamps(after.physical.rows, newIds) &&
      fingerprint(normalizedRecoveryState(after.physical, newIds)) === approved.expectedPhysicalAfterSha,
      "physical after-state differs from recovery receipt");
    commitSent = true;
    await client.query("COMMIT");
    inTransaction = false;
    return { kind: "committed-pending-independent-readback", planReceiptSha: approved.receiptSha,
      expectedLogicalAfterSha: approved.afterSha, observedPhysicalAfterSha: fingerprint(after.physical),
      amounts: approved.amounts, inserts: approved.inserts };
  } catch (error) {
    if (commitSent) throw new Error("Commit outcome uncertain; do not retry without independent readback");
    if (inTransaction) {
      try { await client.query("ROLLBACK"); }
      catch { throw new Error("Rollback could not be confirmed; discard this connection and inspect independently"); }
    }
    throw error;
  }
}
