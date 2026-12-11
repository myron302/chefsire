import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { checkServerIdentity, TLSSocket } from "node:tls";
import { pathToFileURL } from "node:url";
import { fingerprint, normalize, previewInsertGroup } from "../scripts/che-13-grouped-insert-preview.mjs";

const PINNED_MANIFEST = "cb3067816ccbd1707bb51e8db8f6cf48eef27d022334e34d5599133a624914da";
const PINNED_ENDPOINT = "9f3ba31a8baafb13016034402b6f011dc0aa12e0647bdfee63eeee6c0dde049c";
const FIXTURE = "postgresql://che13_grouped_ci:fixture-only@127.0.0.1:55439/chefsire_che13_grouped_ci";
const VERSION = "chef13-seven-direction-insert-v1";
const OPT_IN = "seven-reviewed-directions-insert-only";
const FRESH_MS = 15 * 60 * 1000;
const FIELDS = "id, ingredient_id, text, signature, signature_hash, ratio, context, components, method, provenance, diet_tags, allergen_flags, variants";
const require = (condition, message) => { if (!condition) throw Error(message); };
const sha = (s) => createHash("sha256").update(s).digest("hex");
const equal = (a, b) => fingerprint(a) === fingerprint(b);

function config(env) {
  const raw = env.CHE13_GROUPED_RELEASE_DATABASE_URL;
  let u;
  try { u = new URL(raw); } catch { throw Error("Set the explicit grouped-insert database URL"); }
  require(u.protocol === "postgresql:" && u.hostname && u.username && u.password && !u.search && !u.hash
    && /^\/[a-zA-Z0-9_-]+$/.test(u.pathname), "unsupported URL: no parameters or fragments permitted");
  const host = u.hostname.toLowerCase(), port = Number(u.port || 5432), database = u.pathname.slice(1);
  const role = decodeURIComponent(u.username);
  const isFixture = raw === FIXTURE;
  require(/^[a-zA-Z0-9_@.-]+$/.test(role) && Number.isSafeInteger(port) && port >= 1 && port <= 65535,
    "unsupported role or port");
  require(isFixture || (host.endsWith(".neon.tech") && !host.includes("-pooler") &&
    fingerprint({ host, port, database }) === PINNED_ENDPOINT), "not the pinned direct catalog endpoint or exact disposable fixture");
  const target = { host, port, database, role, tls: !isFixture };
  return { isFixture, target, targetFingerprint: fingerprint(target), connection: { host, port, database,
    user: role, password: decodeURIComponent(u.password), ssl: isFixture ? false : { rejectUnauthorized: true, servername: host },
    connectionTimeoutMillis: 5000, application_name: VERSION } };
}

function checkReceipt(r, c, manifestHash) {
  require(r && r.kind === "read-only-plan" && r.version === VERSION &&
    r.targetFingerprint === c.targetFingerprint && r.manifestHash === manifestHash &&
    (r.state === "before" || r.state === "after") && typeof r.reviewHash === "string" &&
    typeof r.rowSetHash === "string" && typeof r.plannedAt === "string", "invalid or wrong-target plan receipt");
  const { fingerprint: observed, ...payload } = r;
  const elapsed = Date.now() - Date.parse(r.plannedAt);
  require(observed === fingerprint(payload) && Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= FRESH_MS,
    "invalid or stale plan receipt");
}

function stableRowId(entry) {
  const h = sha(VERSION + ":" + entry.key + ":" + entry.expected.sourceIdentity);
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-5" + h.slice(13, 16) + "-8" + h.slice(17, 20) + "-" + h.slice(20, 32);
}

async function inspect(c, manifest, isFixture) {
  const roster = (await c.query(
    "SELECT id, ingredient, aliases FROM public.substitution_ingredients ORDER BY id")).rows;
  const sources = manifest.entries.map((e) => {
    const found = roster.filter((x) => normalize(x.ingredient) === normalize(e.from.ingredient));
    require(found.length === 1, "missing or duplicate planned source");
    return found[0].id;
  });
  const ids = manifest.entries.map(stableRowId);
  require(new Set(ids).size === ids.length, "duplicate proposed row identity");
  const beforeAndPossible = (await c.query("SELECT " + FIELDS + " FROM public.substitutions "
    + "WHERE ingredient_id = ANY($1::varchar[]) OR id = ANY($2::varchar[]) ORDER BY id", [[...new Set(sources)], ids])).rows;
  const atPlannedIds = beforeAndPossible.filter((r) => ids.includes(r.id)).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  require(atPlannedIds.length === 0 || atPlannedIds.length === ids.length, "mixed before/after batch or partial prior attempt");
  const planned = previewInsertGroup(manifest, {
    version: "chef13-direction-observation-v1", completeIngredientRoster: true, ingredients: roster,
    buckets: [...new Set(sources)].map((id) => ({ sourceId: id, complete: true,
      rows: beforeAndPossible.filter((r) => r.ingredient_id === id && !ids.includes(r.id)) })),
  });
  const wanted = planned.planned.map((x, i) => {
    const signature = normalize(x.source) + " => " + normalize(x.target) + " | context:general";
    require(signature.length <= 256, "signature exceeds schema");
    return { id: ids[i], ingredient_id: sources[i], text: x.target, signature, signature_hash: sha(signature),
      ratio: x.ratio, context: "general", components: x.components, method: x.method,
      provenance: [{ source: isFixture ? "synthetic-fixture" : "ChefSire reviewed directional substitution", reviewedFactId: x.key }],
      diet_tags: [], allergen_flags: [], variants: [] };
  });
  const ordered = [...wanted].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const state = atPlannedIds.length === 0 ? "before" : "after";
  if (state === "after") require(equal(atPlannedIds, ordered), "planned row identity exists with different shape, source, or values");
  return { state, wanted, reviewHash: planned.reviewHash, rowSetHash: fingerprint(ordered) };
}

async function guardTables(client) {
  const { rows } = await client.query(`
    SELECT c.relname AS name, c.relkind::text AS kind, c.relrowsecurity AS rls,
      EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) AS triggers,
      EXISTS (SELECT 1 FROM pg_catalog.pg_rewrite r WHERE r.ev_class=c.oid) AS rules,
      EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhparent=c.oid OR i.inhrelid=c.oid) AS inheritance
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN ('substitution_ingredients','substitutions')`);
  require(rows.length === 2 && rows.every((r) => r.kind === "r" && !r.rls && !r.triggers && !r.rules && !r.inheritance),
    "unexpected table type, triggers, rules, inheritance or row-level security");
}

// Neon terminates client TLS at its proxy. pg_stat_ssl describes the downstream
// connection to PostgreSQL, not the link carrying this operator's credentials and queries.
export function matchesInsertTransport(stream, { tls, host }) {
  if (!stream) return false;
  if (!tls) return !(stream instanceof TLSSocket) && stream.encrypted !== true;
  if (!(stream instanceof TLSSocket) || stream.encrypted !== true || stream.authorized !== true ||
      stream.destroyed || stream.servername !== host) return false;
  const certificate = stream.getPeerCertificate();
  return Object.keys(certificate ?? {}).length > 0 && !checkServerIdentity(host, certificate);
}

async function begin(client, c, readOnly) {
  await client.query(readOnly ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN");
  await client.query("SET LOCAL lock_timeout = '2s'");
  await client.query("SET LOCAL statement_timeout = '10s'");
  await client.query("SET LOCAL search_path = pg_catalog, pg_temp; SET LOCAL TIME ZONE 'UTC'");
  const { rows: [o] } = await client.query("SELECT current_database() AS db, current_user AS role, session_user AS initial_role, "
    + "(SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid()) AS ssl");
  require(o?.db === c.target.database && o?.role === c.target.role && o?.initial_role === c.target.role && (!c.isFixture || o?.ssl === false),
    "connected database or role differs from the approved endpoint, or fixture has unexpected PostgreSQL TLS");
  if (!readOnly) await client.query("LOCK TABLE public.substitution_ingredients, public.substitutions IN SHARE ROW EXCLUSIVE MODE");
  await guardTables(client);
}

// A matching private, read-only receipt is necessary for any later separately authorized application.
export async function operateGroupedInsert({ mode = "plan", manifest, receipt, env = process.env } = {}) {
  require(mode === "plan" || mode === "apply", "expected plan or apply");
  const c = config(env);
  require(manifest?.version === "chef13-grouped-insert-preview-v1" && manifest.mode === "review-only" &&
    manifest.entries?.length === 7, "must supply the exact seven-entry group");
  const manifestHash = fingerprint(manifest);
  require(c.isFixture || manifestHash === PINNED_MANIFEST, "manifest differs from the reviewed seven");
  if (mode === "apply") {
    require(env.CHE13_GROUPED_RELEASE_OPT_IN === OPT_IN && env.CHE13_GROUPED_CONFIRM_TARGET === c.targetFingerprint,
      "apply disabled: explicit exact-target confirmation and seven-direction opt-in required");
    checkReceipt(receipt, c, manifestHash);
  } else require(receipt === undefined, "a plan does not consume a receipt");

  const pg = await import("pg");
  const { Client } = pg.default ?? pg;
  const client = new Client(c.connection);
  await client.connect();
  let commitSent = false;
  let committed = false;
  try {
    require(matchesInsertTransport(client.connection?.stream, c.target),
      "client transport differs from the approved endpoint TLS mode or certificate identity");
    await begin(client, c, mode === "plan");
    const live = await inspect(client, manifest, c.isFixture);
    if (mode === "plan") {
      const data = { version: VERSION, kind: "read-only-plan", targetFingerprint: c.targetFingerprint,
        manifestHash, plannedAt: new Date().toISOString(), state: live.state, reviewHash: live.reviewHash,
        rowSetHash: live.rowSetHash, changes: 0 };
      await client.query("ROLLBACK");
      return { ...data, fingerprint: fingerprint(data) };
    }
    checkReceipt(receipt, c, manifestHash);
    require(receipt.reviewHash === live.reviewHash && receipt.rowSetHash === live.rowSetHash &&
      (live.state === "after" || receipt.state === "before"), "review receipt no longer matches locked exact rows");
    if (live.state === "before") {
      for (const x of live.wanted) {
        const r = await client.query("INSERT INTO public.substitutions (" + FIELDS + ") VALUES ("
          + "$1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb)",
        [x.id, x.ingredient_id, x.text, x.signature, x.signature_hash, x.ratio, x.context,
          ...[x.components, x.method, x.provenance, x.diet_tags, x.allergen_flags, x.variants].map((v) => JSON.stringify(v))]);
        require(r.rowCount === 1, "failed exact insert; transaction must roll back");
      }
    }
    const inside = await inspect(client, manifest, c.isFixture);
    require(inside.state === "after" && inside.rowSetHash === live.rowSetHash, "transactional after-state did not verify");
    commitSent = true;
    await client.query("COMMIT");
    committed = true;

    // No later rollback is claimed. A readback failure requires investigation, not replay.
    await begin(client, c, true);
    const after = await inspect(client, manifest, c.isFixture);
    require(after.state === "after" && after.rowSetHash === live.rowSetHash, "post-commit readback changed");
    await client.query("ROLLBACK");
    return { version: VERSION, kind: "applied-readback", targetFingerprint: c.targetFingerprint, manifestHash,
      rowSetHash: after.rowSetHash, state: after.state, changes: live.state === "before" ? 7 : 0 };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (committed) throw Error("COMMIT completed but post-commit verification failed; use read-only reconciliation before retry");
    if (commitSent) throw Error("COMMIT was sent but outcome is unknown; use read-only reconciliation before retry");
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [manifestPath, mode = "plan", receiptPath, ...extra] = process.argv.slice(2);
    require(manifestPath && extra.length === 0 && (mode === "plan" ? !receiptPath : !!receiptPath),
      "usage: node che-13-grouped-insert-release.mjs manifest.json [plan | apply receipt.json]");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    const receipt = receiptPath ? JSON.parse(await readFile(receiptPath, "utf8")) : undefined;
    const result = await operateGroupedInsert({ mode, manifest, receipt });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } catch (error) {
    const message = error.code ? "database or input operation refused; investigate with private read-only diagnostics" : error.message;
    process.stderr.write("grouped insert release refused: " + message + "\n");
    process.exitCode = 1;
  }
}
