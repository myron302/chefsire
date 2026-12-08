import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { previewReviewedPilot, validatePilot } from "./preview-reviewed-substitutions.mjs";

export const DB = "chefsire_che13_fixture";
export const USER = "che13_fixture";
const MARKER = "chef-sire-che13-ephemeral-fixture-v1";
const fixtureClients = new WeakSet();
const SCHEMA = "che13_pilot_fixture";
const MANIFEST_HASH = "e9de86ed15811288c18a6fac0e403ffd014341198e1a093ed94ed072c350568d";
const pilotFile = new URL("../data/substitutions/che-13-reviewed-pilot.json", import.meta.url);
export const loadReviewedManifest = async () => JSON.parse(await readFile(pilotFile, "utf8"));
const PLAN = Object.freeze({
  "miso-to-soy-sauce": {
    original: "miso", signature: "miso => soy sauce | context:general",
    signature_hash: "0bdb00c610e1b1047683f1deabb46865a1f7f102be99977461df99eb8e6897f4",
    text: "soy sauce (general)", context: "general", components: [{ item: "soy sauce" }],
    provenance: [{ source: "substitution_pairs.json", ingredient_original_id: "08115073", ingredient_processed_id: "82a61595",
      substitution_original_id: "865a9052", substitution_processed_id: "dab33b61" }],
  },
  "almond-extract-to-almond-liqueur": {
    original: "almond extract", signature: "almond liqueur",
    signature_hash: "616a1f9a53598244dcf60b01e8006a72772f204de10f235e44dfaaff96375b79",
    text: "almond liqueur", context: "", components: [], provenance: [],
  },
  "buttermilk-to-yogurt-milk": {
    original: "buttermilk", signature: "plain yogurt + milk",
    signature_hash: "b6a0c16e859ff16a344d565cc006abd479ef499d5ed8ec555d2f27e5aa6a2075",
    text: "plain yogurt + milk", context: "", components: [], provenance: [],
  },
});
const normalize = (s) => String(s ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
const digest = (s) => createHash("sha256").update(s).digest("hex");
function stableJson(x) {
  if (x === null || typeof x !== "object") return JSON.stringify(x);
  if (Array.isArray(x)) return "[" + x.map(stableJson).join(",") + "]";
  return "{" + Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + stableJson(x[k])).join(",") + "}";
}
const equal = (a, b) => stableJson(a) === stableJson(b);
const parsedQuantity = (q) => q.amount + " " + q.unit;
const expectedState = (p) => ({ ratio: "", components: p.components, method: {}, provenance: p.provenance });

export function validateFixtureUrl(value) {
  let u;
  try { u = new URL(value); } catch { throw new Error("Expected a loopback CHE-13 fixture URL"); }
  if (u.protocol !== "postgresql:" || u.hostname !== "127.0.0.1" || !u.port ||
      decodeURIComponent(u.username) !== USER || u.pathname !== "/" + DB ||
      u.search || u.hash || !u.password) throw new Error("Expected a loopback CHE-13 fixture URL");
  return { host: "127.0.0.1", database: DB, user: USER, port: Number(u.port),
    password: decodeURIComponent(u.password), ssl: false, connectionTimeoutMillis: 3500 };
}

export async function openFixture(url) {
  const cfg = validateFixtureUrl(url);
  const pg = await import("pg");
  const { Client } = pg.default ?? pg;
  const client = new Client(cfg);
  await client.connect();
  fixtureClients.add(client);
  return client;
}

function identityMatches(row, p) {
  return row.text === p.text && row.signature === p.signature && row.signature_hash === p.signature_hash && row.context === p.context;
}
function mutableState(row) {
  return { ratio: row.ratio, components: row.components, method: row.method, provenance: row.provenance };
}
function desiredState(pilot, entry, old) {
  return {
    ratio: entry.components.map((c) => parsedQuantity(c) + " " + c.ingredient).join(" + ") +
      " per " + parsedQuantity(entry.original) + " " + entry.original.ingredient,
    components: entry.components.map((c) => ({ item: c.ingredient, amount: c.amount, unit: c.unit })),
    method: { action: entry.note },
    provenance: [...old.provenance, { source: pilot.source.title, author: pilot.source.author, edition: pilot.source.edition,
      page: String(entry.sourcePage), reviewedPilotId: entry.id, printedPage: entry.sourcePage, original: entry.original }],
  };
}

export async function enrichFixture(client, { pilot, ids, apply = false } = {}) {
  if (!fixtureClients.has(client)) throw new Error("Expected a loopback fixture client from openFixture");
  validatePilot(pilot);
  if (digest(JSON.stringify(pilot)) !== MANIFEST_HASH) throw new Error("Manifest differs from the reviewed pilot");
  if (!Array.isArray(ids) || !ids.length || ids.length > 3 || new Set(ids).size !== ids.length ||
      ids.some((id) => !Object.hasOwn(PLAN, id))) throw new Error("Only explicitly selected reviewed enrichment IDs are allowed");
  if (typeof apply !== "boolean") throw new Error("Invalid application mode");
  await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");
  try {
    const check = await client.query("SELECT current_database() AS db, current_user AS role");
    if (check.rows[0]?.db !== DB || check.rows[0]?.role !== USER) throw new Error("Fixture session identity mismatch");
    const token = await client.query("SELECT token FROM " + SCHEMA + ".marker");
    if (token.rows.length !== 1 || token.rows[0].token !== MARKER) throw new Error("Missing exact fixture marker");
    if (apply) await client.query("LOCK TABLE " + SCHEMA + ".ingredients, " + SCHEMA + ".substitutions IN SHARE ROW EXCLUSIVE MODE");
    const ingredients = (await client.query("SELECT id, ingredient FROM " + SCHEMA + ".ingredients")).rows;
    const wantedNames = new Set(ids.map((id) => PLAN[id].original));
    const candidateIds = ingredients.filter((r) => wantedNames.has(normalize(r.ingredient))).map((r) => r.id);
    const substitutions = (await client.query(
      "SELECT id, ingredient_id, text, signature, signature_hash, ratio, components, method, provenance, context FROM " +
      SCHEMA + ".substitutions WHERE ingredient_id = ANY($1::text[])", [candidateIds])).rows;
    const report = previewReviewedPilot(pilot, { ingredients, substitutions });
    const result = [];
    for (const id of ids) {
      const entry = pilot.entries.find((e) => e.id === id);
      const p = PLAN[id];
      const match = report.find((x) => x.entryId === id);
      if (!entry || normalize(entry.original.ingredient) !== p.original || match?.ingredientIds.length !== 1 ||
          match.matchedRowIds.length !== 1) throw new Error("Ambiguous or missing reviewed pair: " + id);
      const sameSignature = substitutions.filter((x) => x.ingredient_id === match.ingredientIds[0] && x.signature_hash === p.signature_hash);
      const row = substitutions.find((x) => x.id === match.matchedRowIds[0]);
      if (sameSignature.length !== 1 || sameSignature[0].id !== row?.id || !identityMatches(row, p)) {
        throw new Error("Reviewed signature or exact old identity differs: " + id);
      }
      const old = expectedState(p);
      const next = desiredState(pilot, entry, old);
      const current = mutableState(row);
      if (equal(current, next)) { result.push({ id, action: "unchanged" }); continue; }
      if (!equal(current, old)) throw new Error("Expected old values differ, preserving existing content: " + id);
      if (apply) {
        const changed = await client.query("UPDATE " + SCHEMA + ".substitutions" +
          " SET ratio=$1, components=$2::jsonb, method=$3::jsonb, provenance=$4::jsonb" +
          " WHERE id=$5 AND ingredient_id=$6 AND signature_hash=$7 AND signature=$8 AND text=$9 AND context=$10" +
          " AND ratio=$11 AND components=$12::jsonb AND method=$13::jsonb AND provenance=$14::jsonb",
        [next.ratio, JSON.stringify(next.components), JSON.stringify(next.method), JSON.stringify(next.provenance),
          row.id, row.ingredient_id, row.signature_hash, row.signature, row.text, row.context,
          old.ratio, JSON.stringify(old.components), JSON.stringify(old.method), JSON.stringify(old.provenance)]);
        if (changed.rowCount !== 1) throw new Error("Reviewed row changed unexpectedly: " + id);
      }
      result.push({ id, action: apply ? "enriched-fixture" : "would-enrich-fixture" });
    }
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let client;
  try {
    const [mode, ...ids] = process.argv.slice(2);
    if (!["--preview-fixture", "--apply-fixture"].includes(mode) || ids.length === 0) {
      throw new Error("Use --preview-fixture or --apply-fixture followed by explicit reviewed entry IDs");
    }
    client = await openFixture(process.env.CHE13_FIXTURE_DATABASE_URL);
    const result = await enrichFixture(client, { pilot: await loadReviewedManifest(), ids, apply: mode === "--apply-fixture" });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally { await client?.end(); }
}
