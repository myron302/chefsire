import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { previewReviewedPilot, validatePilot } from "../scripts/preview-reviewed-substitutions.mjs";

const MANIFEST = new URL("../data/substitutions/che-13-reviewed-pilot.json", import.meta.url);
const MANIFEST_SHA = "e9de86ed15811288c18a6fac0e403ffd014341198e1a093ed94ed072c350568d";
const VERSION = "che13-three-reviewed-enrichments-v1";
const MODE = "three-reviewed-enrichments-only";
const normalize = (s) => String(s ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
const hash = (s) => createHash("sha256").update(s).digest("hex");
const stable = (x) => x === null || typeof x !== "object" ? JSON.stringify(x) : Array.isArray(x)
  ? "[" + x.map(stable).join(",") + "]"
  : "{" + Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + stable(x[k])).join(",") + "}";
const same = (a, b) => stable(a) === stable(b);

const definitions = [
  {
    key: "miso-to-soy-sauce", name: "miso", text: "soy sauce (general)", context: "general",
    signature: "miso => soy sauce | context:general", digest: "0bdb00c610e1b1047683f1deabb46865a1f7f102be99977461df99eb8e6897f4",
    components: [{ item: "soy sauce" }],
    provenance: [{ source: "substitution_pairs.json", ingredient_original_id: "08115073", ingredient_processed_id: "82a61595",
      substitution_original_id: "865a9052", substitution_processed_id: "dab33b61" }],
  },
  {
    key: "almond-extract-to-almond-liqueur", name: "almond extract", text: "almond liqueur", context: "",
    signature: "almond liqueur", digest: "616a1f9a53598244dcf60b01e8006a72772f204de10f235e44dfaaff96375b79",
    components: [], provenance: [],
  },
  {
    key: "buttermilk-to-yogurt-milk", name: "buttermilk", text: "plain yogurt + milk", context: "",
    signature: "plain yogurt + milk", digest: "b6a0c16e859ff16a344d565cc006abd479ef499d5ed8ec555d2f27e5aa6a2075",
    components: [], provenance: [],
  },
];

export function readConfig(env) {
  let u;
  try { u = new URL(env.CHE13_OPERATOR_DATABASE_URL); }
  catch { throw new Error("Set the explicit CHE13_OPERATOR_DATABASE_URL"); }
  if (u.protocol !== "postgresql:" || !u.hostname || !u.username || !u.password ||
      !/^\/[a-zA-Z0-9_-]+$/.test(u.pathname) || u.search || u.hash) {
    throw new Error("Use an explicit PostgreSQL URL without parameters or fragments");
  }
  const host = u.hostname, port = Number(u.port || 5432), database = u.pathname.slice(1), role = decodeURIComponent(u.username);
  if (!/^[a-zA-Z0-9_@.-]+$/.test(role) || !Number.isSafeInteger(port) || port < 1 || port > 65535)
    throw new Error("Unsupported database target");
  const target = { host, port, database, role };
  // A fixture on loopback does not need TLS. Every non-loopback endpoint does.
  const ssl = host === "127.0.0.1" ? false : { rejectUnauthorized: true };
  return { target, connection: { host, port, database, user: role, password: decodeURIComponent(u.password),
    ssl, connectionTimeoutMillis: 5000, application_name: VERSION }, optIn: env.CHE13_OPERATOR_WRITE_OPT_IN,
    expectedTarget: env.CHE13_OPERATOR_CONFIRM_TARGET };
}
const targetKey = (t) => t.host + ":" + t.port + "/" + t.database + "@" + t.role;

function confirmWrite(mode, config, receipt) {
  if (mode === "plan") return;
  if (config.optIn !== MODE || config.expectedTarget !== targetKey(config.target))
    throw new Error("Write disabled: explicit opt-in and exact target confirmation required");
  const expectedKind = mode === "apply" ? "plan" : "applied";
  if (receipt?.kind !== expectedKind) throw new Error("Expected a prior " + expectedKind + " receipt");
}

async function state(client, pilot) {
  const ingredients = (await client.query("SELECT id, ingredient FROM public.substitution_ingredients")).rows;
  const names = new Set(definitions.map((r) => r.name));
  const ids = ingredients.filter((r) => names.has(normalize(r.ingredient))).map((r) => r.id);
  const rows = (await client.query(
    "SELECT id, ingredient_id, text, context, ratio, components, method, signature, signature_hash, provenance " +
    "FROM public.substitutions WHERE ingredient_id = ANY($1::text[])", [ids])).rows;
  const report = previewReviewedPilot(pilot, { ingredients, substitutions: rows });
  return definitions.map((d) => {
    const match = report.find((m) => m.entryId === d.key);
    const e = pilot.entries.find((m) => m.id === d.key);
    if (!e || normalize(e.original.ingredient) !== d.name || match?.ingredientIds?.length !== 1 ||
        match.matchedRowIds.length !== 1) throw new Error("Missing or ambiguous exact pair: " + d.key);
    const row = rows.find((r) => r.id === match.matchedRowIds[0]);
    const matches = rows.filter((r) => r.ingredient_id === match.ingredientIds[0] && r.signature_hash === d.digest);
    if (matches.length !== 1 || matches[0].id !== row?.id || row.signature !== d.signature ||
        row.text !== d.text || row.context !== d.context) throw new Error("Reviewed row identity differs: " + d.key);
    const identity = { id: row.id, ingredientId: row.ingredient_id, signatureHash: row.signature_hash,
      signature: row.signature, text: row.text, context: row.context, key: d.key };
    const before = { ratio: "", components: d.components, method: {}, provenance: d.provenance };
    const amount = (x) => x.amount + " " + x.unit + " " + x.ingredient;
    const after = {
      ratio: e.components.map(amount).join(" + ") + " per " + amount(e.original),
      components: e.components.map((x) => ({ item: x.ingredient, amount: x.amount, unit: x.unit })),
      method: { action: e.note },
      provenance: [...d.provenance, { source: pilot.source.title, author: pilot.source.author, edition: pilot.source.edition,
        page: String(e.sourcePage), printedPage: e.sourcePage, reviewedPilotId: e.id, original: e.original }],
    };
    if (after.ratio.length > 160) throw new Error("Reviewed ratio exceeds schema bound");
    const current = { ratio: row.ratio, components: row.components, method: row.method, provenance: row.provenance };
    const status = same(current, before) ? "before" : same(current, after) ? "after" : "conflict";
    if (status === "conflict") throw new Error("Unexpected old values or later edit: " + d.key);
    return { identity, before, after, status };
  });
}
const serialRows = (rows) => rows.map(({ identity, before, after }) => ({ identity, before, after }));
const projection = (r) => ({ version: r.version, target: r.target, manifestSha: r.manifestSha, kind: r.kind, status: r.status, changed: r.changed, rows: r.rows });
const fingerprint = (r) => hash(stable(projection(r)));

function makeReceipt(kind, target, rows, status, changed) {
  const data = { version: VERSION, kind, target, manifestSha: MANIFEST_SHA,
    rows: serialRows(rows), status, changed };
  return { ...data, fingerprint: fingerprint(data) };
}
function verifyReceipt(receipt, target, rows, kind) {
  if (receipt?.kind !== kind || receipt.version !== VERSION || receipt.manifestSha !== MANIFEST_SHA ||
      !same(receipt.target, target) || receipt.fingerprint !== fingerprint(receipt) ||
      !same(receipt.rows, serialRows(rows))) throw new Error("Receipt does not match the pinned rows and current target");
}
async function compareAndSet(client, identity, before, after) {
  const a = await client.query(
    "UPDATE public.substitutions SET ratio=$1, components=$2::jsonb, method=$3::jsonb, provenance=$4::jsonb " +
    "WHERE id=$5 AND ingredient_id=$6 AND signature_hash=$7 AND signature=$8 AND text=$9 AND context=$10 " +
    "AND ratio=$11 AND components=$12::jsonb AND method=$13::jsonb AND provenance=$14::jsonb",
    [after.ratio, JSON.stringify(after.components), JSON.stringify(after.method), JSON.stringify(after.provenance),
      identity.id, identity.ingredientId, identity.signatureHash, identity.signature, identity.text, identity.context,
      before.ratio, JSON.stringify(before.components), JSON.stringify(before.method), JSON.stringify(before.provenance)]);
  if (a.rowCount !== 1) throw new Error("Conditional write refused: " + identity.key);
}

export async function operate({ mode = "plan", env = process.env, receipt } = {}) {
  if (!["plan", "apply", "rollback"].includes(mode)) throw new Error("Unknown operation");
  const config = readConfig(env);
  confirmWrite(mode, config, receipt);
  const pilot = validatePilot(JSON.parse(await readFile(MANIFEST, "utf8")));
  if (hash(JSON.stringify(pilot)) !== MANIFEST_SHA) throw new Error("Manifest changed after review");
  const pg = await import("pg");
  const { Client } = pg.default ?? pg;
  const client = new Client(config.connection);
  await client.connect();
  try {
    await client.query(mode === "plan" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN");
    await client.query("SET LOCAL lock_timeout = '2s'");
    await client.query("SET LOCAL statement_timeout = '10s'");
    const target = (await client.query("SELECT current_database() AS db, current_user AS role")).rows[0];
    if (target?.db !== config.target.database || target?.role !== config.target.role)
      throw new Error("Connected database or role does not match the exact target");
    if (mode !== "plan") await client.query(
      "LOCK TABLE public.substitution_ingredients, public.substitutions IN SHARE ROW EXCLUSIVE MODE");
    const rows = await state(client, pilot);
    const initial = new Set(rows.map((r) => r.status));
    if (initial.size !== 1) throw new Error("Mixed before/after rows; batch requires operator reconciliation");
    const [status] = initial;
    if (mode === "plan") {
      await client.query("ROLLBACK");
      return makeReceipt("plan", config.target, rows, status, 0);
    }
    verifyReceipt(receipt, config.target, rows, mode === "apply" ? "plan" : "applied");
    if (mode === "apply" && receipt.status !== "before") throw new Error("Apply requires an eligible before-state plan");
    if (mode === "rollback" && receipt.status !== "after") throw new Error("Rollback requires an applied after-state receipt");
    const goal = mode === "apply" ? "after" : "before";
    if (status !== goal) {
      for (const r of rows) await compareAndSet(client, r.identity,
        status === "before" ? r.before : r.after, goal === "after" ? r.after : r.before);
    }
    const verified = await state(client, pilot);
    if (!verified.every((r) => r.status === goal) || !same(serialRows(verified), serialRows(rows)))
      throw new Error("Transactional readback did not match; rolled back");
    await client.query("COMMIT");
    return makeReceipt(mode === "apply" ? "applied" : "rolled-back", config.target, verified, goal,
      status === goal ? 0 : rows.length);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { await client.end(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [mode = "plan", receiptFile, ...extra] = process.argv.slice(2);
    if (extra.length || (mode === "plan" ? !!receiptFile : !receiptFile)) throw new Error("Use plan, apply <plan.json>, or rollback <applied.json>");
    const receipt = receiptFile ? JSON.parse(await readFile(receiptFile, "utf8")) : undefined;
    console.log(JSON.stringify(await operate({ mode, receipt }), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
