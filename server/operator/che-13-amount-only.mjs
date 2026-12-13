import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { previewAmountOnly, readAmountOnlyManifest } from "../scripts/preview-che13-amount-only.mjs";

const VERSION = "che13-two-amounts-v1";
const PIN = "b85baa3a2786c771b0fe938479400e3bfdf2b026648ab0fe04a76496b4457850";
const KEYS = ["ripe-bael-fruit-to-ripe-mangosteen", "onion-powder-to-onion-flakes"];
const hash = (s) => createHash("sha256").update(s).digest("hex");
const norm = (s) => String(s ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
const stable = (x) => x === null || typeof x !== "object" ? JSON.stringify(x) : Array.isArray(x)
  ? "[" + x.map(stable).join(",") + "]"
  : "{" + Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + stable(x[k])).join(",") + "}";
const same = (a, b) => stable(a) === stable(b);

export function readConfig(env) {
  let u;
  try { u = new URL(env.CHE13_AMOUNT_DATABASE_URL); }
  catch { throw new Error("Set the explicit CHE13_AMOUNT_DATABASE_URL"); }
  if (u.protocol !== "postgresql:" || !u.hostname || !u.username || !u.password ||
      !/^\/[a-zA-Z0-9_-]+$/.test(u.pathname) || u.search || u.hash)
    throw new Error("Use an explicit PostgreSQL URL without parameters or fragments");
  const host = u.hostname, port = Number(u.port || 5432), database = u.pathname.slice(1), role = decodeURIComponent(u.username);
  if (!/^[a-zA-Z0-9_@.-]+$/.test(role) || !Number.isSafeInteger(port) || port < 1 || port > 65535)
    throw new Error("Unsupported database target");
  return { target: { host, port, database, role }, connection: { host, port, database, user: role,
    password: decodeURIComponent(u.password), ssl: host === "127.0.0.1" ? false : { rejectUnauthorized: true },
    connectionTimeoutMillis: 5000, application_name: VERSION }, optIn: env.CHE13_AMOUNT_WRITE_OPT_IN,
    expectedTarget: env.CHE13_AMOUNT_CONFIRM_TARGET };
}
const targetKey = (t) => t.host + ":" + t.port + "/" + t.database + "@" + t.role;

async function state(client, manifest) {
  const ingredients = (await client.query("SELECT id, ingredient FROM public.substitution_ingredients")).rows;
  const names = new Set(manifest.entries.map((e) => norm(e.target.ingredient)));
  const ids = ingredients.filter((r) => names.has(norm(r.ingredient))).map((r) => r.id);
  const stored = (await client.query(
    "SELECT to_jsonb(s) AS row, to_jsonb(s) - 'ratio' AS unchanged FROM public.substitutions s " +
    "WHERE s.ingredient_id = ANY($1::text[])", [ids])).rows;
  const reviewed = previewAmountOnly(manifest, { completeSnapshot: true, ingredients,
    substitutions: stored.map(({ row }) => ({ ...row, ratio: "" })) });
  return manifest.entries.map((e, idx) => {
    const p = reviewed[idx];
    if (p.key !== e.key || p.status !== "review-amount-only")
      throw new Error("Reviewed exact pair refused: " + e.key + " (" + p.status + ")");
    const ingredient = ingredients.find((i) => norm(i.ingredient) === norm(e.target.ingredient));
    const selected = stored.find(({ row }) => row.ingredient_id === ingredient.id &&
      row.signature_hash === hash(e.target.signature));
    if (!selected) throw new Error("Reviewed exact row missing: " + e.key);
    const before = p.proposal.expected.ratio, after = p.proposal.set.ratio;
    if (typeof after !== "string" || !after || after.length > 160 || before !== "")
      throw new Error("Invalid reviewed ratio: " + e.key);
    const status = selected.row.ratio === before ? "before" : selected.row.ratio === after ? "after" : "conflict";
    if (status === "conflict") throw new Error("Unexpected ratio or later edit: " + e.key);
    return { identity: { key: e.key, id: selected.row.id, ingredientId: ingredient.id, ingredient: ingredient.ingredient,
      unchangedHash: hash(stable(selected.unchanged)) }, before, after, status };
  });
}

const serial = (rows) => rows.map(({ identity, before, after }) => ({ identity, before, after }));
const signed = ({ version, kind, target, manifestSha, rows, status, changed }) =>
  ({ version, kind, target, manifestSha, rows, status, changed });
const fingerprint = (r) => hash(stable(signed(r)));

function receiptFor(kind, target, rows, status, changed) {
  const value = { version: VERSION, kind, target, manifestSha: PIN, rows: serial(rows), status, changed };
  return { ...value, fingerprint: fingerprint(value) };
}

function verifyReceipt(value, target, rows, mode) {
  const kind = mode === "apply" ? "plan" : "applied", status = mode === "apply" ? "before" : "after";
  if (value?.kind !== kind || value.status !== status || value.version !== VERSION || value.manifestSha !== PIN ||
      !same(value.target, target) || !same(value.rows, serial(rows)) || value.fingerprint !== fingerprint(value))
    throw new Error("Receipt does not match the pinned rows, prior state and exact target");
}

export async function operate({ mode = "plan", env = process.env, receipt } = {}) {
  if (!["plan", "apply", "rollback"].includes(mode)) throw new Error("Unknown operation");
  const config = readConfig(env);
  if (mode !== "plan" && (config.optIn !== VERSION || config.expectedTarget !== targetKey(config.target) || !receipt))
    throw new Error("Write disabled: explicit opt-in, exact target confirmation and receipt required");
  const manifest = readAmountOnlyManifest();
  if (hash(JSON.stringify(manifest)) !== PIN || !same(manifest.entries.map((e) => e.key), KEYS))
    throw new Error("Amount-only manifest differs from the pinned two reviewed additions");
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
    const rows = await state(client, manifest);
    const initial = new Set(rows.map((r) => r.status));
    if (initial.size !== 1) throw new Error("Mixed before/after rows; batch requires reconciliation");
    const [status] = initial;
    if (mode === "plan") {
      await client.query("ROLLBACK");
      return receiptFor("plan", config.target, rows, status, 0);
    }
    verifyReceipt(receipt, config.target, rows, mode);
    const goal = mode === "apply" ? "after" : "before";
    if (status !== goal) {
      for (const r of rows) {
        const res = await client.query("UPDATE public.substitutions SET ratio=$1 " +
          "WHERE id=$2 AND ingredient_id=$3 AND ratio=$4", [r[goal], r.identity.id, r.identity.ingredientId, r[status]]);
        if (res.rowCount !== 1) throw new Error("Conditional write refused: " + r.identity.key);
      }
    }
    const verified = await state(client, manifest);
    if (!verified.every((r) => r.status === goal) || !same(serial(verified), serial(rows)))
      throw new Error("Transactional readback or non-ratio fields changed; rolled back");
    await client.query("COMMIT");
    return receiptFor(mode === "apply" ? "applied" : "rolled-back", config.target, rows, goal,
      status === goal ? 0 : rows.length);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { await client.end(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [mode = "plan", receiptFile, ...extra] = process.argv.slice(2);
    if (extra.length || (mode === "plan" ? !!receiptFile : !receiptFile))
      throw new Error("Use plan, apply <plan.json>, or rollback <applied.json>");
    const receipt = receiptFile ? JSON.parse(await readFile(receiptFile, "utf8")) : undefined;
    console.log(JSON.stringify(await operate({ mode, receipt }), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
