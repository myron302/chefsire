import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { previewReviewedAmounts } from "../scripts/preview-che13-reviewed-amount-manifest.mjs";

const VERSION = "che13-reviewed-233-amounts-v1";
const MANIFEST_SHA = "ec2ec3ae1f18ef639c7f44ef60f12a2aa5f3d333bff7ecf98c5eefa3eaa9210f";
const REVIEW_SHA = "83055edfc8db34a5310e84c1389a26269882599b05c1f57305111b3ce7885f7e";
const COUNT = 233;
const sha = (s) => createHash("sha256").update(s).digest("hex");
const canonical = (x) => x === null || typeof x !== "object" ? JSON.stringify(x) : Array.isArray(x)
  ? "[" + x.map(canonical).join(",") + "]"
  : "{" + Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + canonical(x[k])).join(",") + "}";
const digest = (x) => sha(canonical(x));
const norm = (s) => s.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
const select = (object, keys) => Object.fromEntries(keys.map((k) => [k, object[k]]));
const ingredientKeys = ["id", "ingredient", "aliases"];
const rowKeys = ["id", "ingredient_id", "text", "signature", "signature_hash", "context", "ratio",
  "components", "method", "provenance", "diet_tags", "allergen_flags", "variants"];

function parseBatch(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 1024 * 1024 || sha(bytes) !== MANIFEST_SHA)
    throw new Error("Supplied private manifest does not match this operator's pinned exact file bytes");
  const batch = JSON.parse(bytes.toString("utf8"));
  if (batch?.version !== "che13-amount-233-review-only-v1" ||
      !Array.isArray(batch.chunks) || batch.chunks.length !== 3 ||
      batch.chunks.some((chunk, i) => chunk?.manifest?.entries?.length !== [100,100,33][i]) ||
      sha(JSON.stringify(batch.chunks.map(chunk => chunk.reviewHash))) !== REVIEW_SHA)
    throw new Error("Unexpected pinned release scope");
  const entries = batch.chunks.flatMap(chunk => chunk.manifest.entries);
  if (new Set(entries.map(entry => entry.key)).size !== COUNT)
    throw new Error("Repeated release key");
  return { chunks: batch.chunks, entries };
}

function config(env) {
  if (env.DATABASE_URL) throw new Error("Unset application DATABASE_URL; supply the dedicated batch endpoint only");
  let url;
  try { url = new URL(env.CHE13_233_DATABASE_URL); }
  catch { throw new Error("Set the explicit CHE13_233_DATABASE_URL"); }
  if (url.protocol !== "postgresql:" || !url.hostname || !url.username || !url.password ||
      !/^\/[a-zA-Z0-9_-]+$/.test(url.pathname) || url.search || url.hash || /[?#]/.test(url.href))
    throw new Error("Use an explicit PostgreSQL URL without parameters or fragments");
  const host = url.hostname.toLowerCase(), port = Number(url.port || 5432), database = url.pathname.slice(1);
  const role = decodeURIComponent(url.username);
  if (!/^[a-zA-Z0-9_.-]{1,63}$/.test(role) || !Number.isSafeInteger(port) || port < 1 || port > 65535)
    throw new Error("Unsupported database target");
  const fixture = host === "127.0.0.1" && port === 55440 && database === "chefsire_che13_release_233_ci" && role === "che13_release_233_ci";
  if (!fixture && !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.neon\.tech$/.test(host))
    throw new Error("Target must be an explicit Neon TLS endpoint or the exact disposable CI fixture");
  return { target: { host, port, database, role }, connection: { host, port, database, user: role,
    password: decodeURIComponent(url.password), ssl: fixture ? false : { rejectUnauthorized: true, servername: host },
    connectionTimeoutMillis: 5000, application_name: VERSION }, optIn: env.CHE13_233_WRITE_OPT_IN,
    confirm: env.CHE13_233_CONFIRM_TARGET, manifestPin: env.CHE13_233_CONFIRM_MANIFEST_SHA };
}

const targetName = (t) => t.host + ":" + t.port + "/" + t.database + "@" + t.role;

async function guardTables(client) {
  const { rows } = await client.query(`
    SELECT c.relname AS name, c.relkind::text AS kind, c.relrowsecurity AS rls,
      EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) AS triggers,
      EXISTS (SELECT 1 FROM pg_catalog.pg_rewrite r WHERE r.ev_class=c.oid) AS rules,
      EXISTS (SELECT 1 FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_attribute a
        ON a.attrelid=k.confrelid AND a.attnum=ANY(k.confkey)
        WHERE k.contype='f' AND k.confrelid=c.oid AND a.attname='ratio') AS ratio_references,
      EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhparent=c.oid OR i.inhrelid=c.oid) AS inheritance
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname='public' AND c.relname IN ('substitution_ingredients','substitutions')`);
  if (rows.length !== 2 || rows.some((r) => r.kind !== "r" || r.rls || r.triggers || r.rules || r.inheritance || r.ratio_references))
    throw new Error("Unexpected table type, triggers, rules, inheritance row-level security, or ratio foreign-key references; aborting");
}

async function state(client, manifest) {
  await guardTables(client);
  const ingredients = (await client.query("SELECT to_jsonb(i) AS data FROM public.substitution_ingredients i ORDER BY i.id")).rows
    .map((r) => r.data);
  const from = new Set(manifest.entries.map((e) => norm(e.from.ingredient)));
  const ingredientIds = ingredients.filter((i) => from.has(norm(i.ingredient))).map((i) => i.id);
  const full = (await client.query(
    "SELECT to_jsonb(s) AS data FROM public.substitutions s WHERE s.ingredient_id = ANY($1::text[]) ORDER BY s.id",
    [ingredientIds])).rows.map((r) => r.data);
  const projected = full.map((r) => select(r, rowKeys));
  // #1624 expects exact blank before fields. Check actual stored ratios separately below;
  // no after/replay branch is allowed to replace an unexpected third value.
  const snapshot = { completeIngredients: true, completeSubstitutionSourceIds: ingredientIds,
    ingredients: ingredients.map((r) => select(r, ingredientKeys)),
    substitutions: projected.map((r) => ({ ...r, ratio: "" })) };
  const reviews = manifest.chunks.flatMap(chunk => {
    const preview = previewReviewedAmounts(chunk.manifest, snapshot);
    if (preview.reviewHash !== chunk.reviewHash) throw new Error("Canonical review pin differs");
    return preview.results;
  });
  const touched = new Map();
  const statuses = new Set();
  for (const [i, entry] of manifest.entries.entries()) {
    const review = reviews[i];
    if (review.status !== "eligible-for-editorial-review" || review.key !== entry.key)
      throw new Error("Whole batch held: entry " + (i + 1) + " " + review.reason);
    const source = ingredients.find((r) => norm(r.ingredient) === norm(entry.from.ingredient));
    const row = full.find((r) => r.ingredient_id === source.id && r.signature === entry.target.signature &&
      r.signature_hash === entry.target.signatureSha256);
    if (!row || touched.has(row.id) || typeof review.draftDisplay !== "string" ||
        !review.draftDisplay || review.draftDisplay.length > 160)
      throw new Error("Missing, repeated or invalid directional row at entry " + (i + 1));
    if (row.ratio !== "" && row.ratio !== review.draftDisplay)
      throw new Error("Unexpected ratio at entry " + (i + 1));
    statuses.add(row.ratio === "" ? "before" : "after");
    touched.set(row.id, { id: row.id, source: source.id, signature: row.signature, signatureHash: row.signature_hash,
      next: review.draftDisplay });
  }
  if (touched.size !== COUNT || statuses.size !== 1) throw new Error("Mixed before/after or incomplete batch");
  // Digest all full ingredient rows and all directional options, including unrelated controls.
  // Only the 233 guarded ratios are excluded, preserving whole-scope comparison across replay/readback.
  const scope = digest({ ingredients, rows: full.map((r) => touched.has(r.id) ? { ...r, ratio: "" } : r) });
  return { touched, scope, status: [...statuses][0] };
}

function receipt(kind, target, observed, changed) {
  const detail = { version: VERSION, kind, target, manifestSha: MANIFEST_SHA, reviewSha: REVIEW_SHA,
    scope: observed.scope, status: observed.status, count: COUNT, changed };
  return { ...detail, receiptSha: digest(detail) };
}

function checkReceipt(input, settings, observed, mode) {
  const kind = mode === "apply" ? "plan" : "applied";
  // Original applied receipt (not a later replay receipt) is required for the inverse.
  const accepted = receipt(kind, settings.target, { ...observed, status: mode === "apply" ? "before" : "after" },
    mode === "apply" ? 0 : COUNT);
  if (!input || digest(input) !== digest(accepted))
    throw new Error("Receipt does not match original mode, exact target, reviewed scope, and full directional readback");
}

/** Explicit manual operator, not imported by the application. */
export async function operate({ mode, bytes, input, env }) {
  if (!["plan", "apply", "rollback"].includes(mode)) throw new Error("Unsupported mode");
  const manifest = parseBatch(bytes);
  const settings = config(env);
  if (mode !== "plan" && (settings.optIn !== VERSION || settings.confirm !== targetName(settings.target) ||
      settings.manifestPin !== MANIFEST_SHA || !input))
    throw new Error("Write disabled: manifest digest, exact target, opt-in and receipt are required");
  const { default: pg } = await import("pg");
  const client = new pg.Client(settings.connection);
  const { target } = settings;
  await client.connect();
  try {
    await client.query(mode === "plan" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN");
    await client.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'; SET LOCAL row_security=off; " +
      "SET LOCAL search_path=pg_catalog,pg_temp; SET LOCAL TIME ZONE 'UTC'");
    const identity = (await client.query("SELECT current_database() AS db,current_user AS role")).rows[0];
    if (identity?.db !== target.database || identity?.role !== target.role) throw new Error("Unexpected connected database or role");
    await client.query("LOCK TABLE public.substitution_ingredients, public.substitutions IN " +
      (mode === "plan" ? "ACCESS SHARE" : "SHARE ROW EXCLUSIVE") + " MODE");
    const old = await state(client, manifest);
    if (mode === "plan") {
      await client.query("ROLLBACK");
      return receipt("plan", target, old, 0);
    }
    checkReceipt(input, settings, old, mode);
    const desired = mode === "apply" ? "after" : "before";
    let changed = 0;
    if (old.status !== desired) for (const r of old.touched.values()) {
      const result = await client.query("UPDATE public.substitutions SET ratio=$1 WHERE id=$2 AND ingredient_id=$3 " +
        "AND signature=$4 AND signature_hash=$5 AND ratio=$6",
      [mode === "apply" ? r.next : "", r.id, r.source, r.signature, r.signatureHash, mode === "apply" ? "" : r.next]);
      if (result.rowCount !== 1) throw new Error("Directional compare-and-set refused; all updates rolled back");
      changed += 1;
    }
    const verified = await state(client, manifest);
    if (verified.scope !== old.scope || verified.status !== desired || (changed !== 0 && changed !== COUNT))
      throw new Error("Independent transactional readback refused; all updates rolled back");
    await client.query("COMMIT");
    return receipt(mode === "apply" ? "applied" : "rolled-back", target, verified, changed);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally { await client.end(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const args = process.argv.slice(2);
    const [mode, manifestFile, receiptFile, ...extra] = ["plan", "apply", "rollback"].includes(args[0])
      ? args : ["plan", ...args];
    if (!manifestFile || extra.length || (mode === "plan" ? !!receiptFile : !receiptFile))
      throw new Error("Use plan <private-manifest>, apply <private-manifest> <plan-receipt>, or rollback <private-manifest> <applied-receipt>");
    const bytes = await readFile(manifestFile);
    const input = receiptFile ? JSON.parse(await readFile(receiptFile, "utf8")) : undefined;
    console.log(JSON.stringify(await operate({ mode, bytes, input, env: process.env })));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

