import { createHash } from "node:crypto";

const ensure = (condition, message) => { if (!condition) throw new Error(message); };
const shape = (value, keys, label) => ensure(
  value && Object.getPrototypeOf(value) === Object.prototype &&
  Object.keys(value).sort().join("|") === [...keys].sort().join("|"),
  `Unexpected ${label} fields`,
);
const canonical = (value) => Array.isArray(value)
  ? `[${value.map(canonical).join(",")}]`
  : value !== null && typeof value === "object"
    ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`
    : JSON.stringify(value);
const sha = value => createHash("sha256").update(value).digest("hex");
export const fingerprint = value => sha(canonical(value));
const same = (a, b) => canonical(a) === canonical(b);
const uriFreeId = value => typeof value === "string" && /^fixture-[a-z0-9-]{1,64}$/.test(value);
const string = (value, limit) => typeof value === "string" && !/[\u0000\uD800-\uDFFF]/u.test(value) &&
  [...value].length <= limit;
const norm = s => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const DATE = /^2099-01-01T00:00:00\.\d{3}Z$/;
const TABLES = ["substitution_ingredients", "substitutions"];
const SESSION = { database: "fixture-che13", role: "fixture-reviewer", transport: "in-memory",
  isolation: "read-committed" };
const RELATION = { kind: "ordinary", rls: false, forceRls: false,
  triggers: [], rules: [], parents: [], children: [] };
const MAX = 2000;

function checkMetadata(fixture) {
  shape(fixture, ["mode", "session", "relations", "buckets"], "fixture");
  ensure(fixture.mode === "synthetic-only" && same(fixture.session, SESSION),
    "Expected synthetic session identity and transport");
  shape(fixture.relations, TABLES, "relation set");
  ensure(TABLES.every(name => same(fixture.relations[name], RELATION)),
    "Unexpected synthetic relation characteristics");
}
const ROW = ["id", "ingredient_id", "text", "signature", "signature_hash",
  "ratio", "context", "components", "method", "diet_tags", "allergen_flags", "variants", "provenance", "created_at"];
const positiveAmount = value => typeof value === "number" && Number.isFinite(value) && value > 0;
const quantityToken = "(?:[1-9]\\d*(?:\\.\\d+)?|0\\.\\d*[1-9]\\d*|(?:[1-9]\\d* )?[1-9]\\d*/[1-9]\\d*|[1-9]\\d* ?[¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|[¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])";
const amountRange = new RegExp(`^${quantityToken}(?:[–-]${quantityToken})?$`, "u");
const componentFields = ["item", "note", "amount", "unit"];
function checkComponent(component) {
  const optional = componentFields.slice(1).filter(key => Object.hasOwn(component ?? {}, key));
  shape(component, ["item", ...optional], "component");
  ensure(string(component.item, 256) && norm(component.item) &&
    (!Object.hasOwn(component, "note") || string(component.note, 1024)), "Invalid fixture component text");
  const measured = Object.hasOwn(component, "amount");
  ensure(measured === Object.hasOwn(component, "unit"), "Incomplete fixture measurement");
  if (measured) ensure(
    (positiveAmount(component.amount) ||
      (string(component.amount, 32) && amountRange.test(component.amount))) &&
    string(component.unit, 48) && norm(component.unit), "Invalid fixture measurement");
}
function checkRow(row, owner, needsTimestamp) {
  shape(row, needsTimestamp ? ROW : ROW.filter(key => key !== "created_at"), "row");
  ensure(uriFreeId(row.id) && row.ingredient_id === owner && string(row.text, 256) &&
    norm(row.text) && string(row.signature, 256) && norm(row.signature) &&
    row.signature_hash === sha(row.signature) && string(row.ratio, 160) && string(row.context, 80),
  "Invalid row identity or text values");
  for (const key of ["diet_tags", "allergen_flags", "variants", "provenance"]) {
    ensure(Array.isArray(row[key]) && row[key].length <= 24 &&
      row[key].every(entry => string(entry, 256) && norm(entry)), "Invalid fixture list");
  }
  ensure(Array.isArray(row.components) && row.components.length <= 24, "Invalid fixture components");
  for (const component of row.components) checkComponent(component);
  const methodKeys = ["note", "action"].filter(key => Object.hasOwn(row.method ?? {}, key));
  shape(row.method, methodKeys, "method");
  for (const key of methodKeys)
    ensure(string(row.method[key], 1024) && norm(row.method[key]), "Invalid fixture method text");
  if (needsTimestamp)
    ensure(typeof row.created_at === "string" && DATE.test(row.created_at), "Missing fixture creation timestamp");
}
function checkFixture(fixture) {
  checkMetadata(fixture);
  ensure(Array.isArray(fixture.buckets) && fixture.buckets.length > 0 &&
    fixture.buckets.length <= MAX, "Invalid fixture bucket set");
  const rows = new Set(), names = new Set(), owners = new Set();
  for (const bucket of fixture.buckets) {
    shape(bucket, ["owner", "rows"], "bucket");
    shape(bucket.owner, ["id", "name", "aliases"], "owner");
    const { id, name, aliases } = bucket.owner;
    ensure(uriFreeId(id) && !owners.has(id) && string(name, 256) && norm(name) &&
      Array.isArray(aliases) && aliases.length <= 24 &&
      aliases.every(alias => string(alias, 256) && norm(alias)), "Invalid fixture owner");
    owners.add(id);
    for (const label of [name, ...aliases].map(norm)) {
      ensure(!names.has(label), "Ambiguous fixture owner label");
      names.add(label);
    }
    ensure(Array.isArray(bucket.rows) && bucket.rows.length <= MAX, "Invalid fixture rows");
    const signatures = new Set();
    for (const row of bucket.rows) {
      checkRow(row, id, true);
      ensure(!rows.has(row.id) && !signatures.has(row.signature_hash), "Duplicate fixture row identity");
      rows.add(row.id);
      signatures.add(row.signature_hash);
    }
    ensure(rows.size <= MAX, "Too many fixture rows");
  }
}

/** Synthetic review only. No connectors, files, SQL, live attestations, or apply mode. */
export function planMixedFixture(fixture, packet, pins) {
  checkFixture(fixture);
  shape(packet, ["version", "changes"], "packet");
  shape(pins, ["packetSha", "beforeSha"], "pins");
  ensure(digest(pins.packetSha) && digest(pins.beforeSha) &&
    fingerprint(fixture) === pins.beforeSha && fingerprint(packet) === pins.packetSha,
  "Exact fixture or packet fingerprint differs");
  const supportsCorrection = packet.version === "che13-synthetic-mixed-v2";
  ensure((supportsCorrection || packet.version === "che13-synthetic-mixed-v1") && Array.isArray(packet.changes) &&
    packet.changes.length > 0 && packet.changes.length <= MAX, "Invalid fixture packet");
  const next = structuredClone(fixture);
  const buckets = new Map(next.buckets.map(bucket => [bucket.owner.id, bucket]));
  const rows = new Map(fixture.buckets.flatMap(bucket => bucket.rows.map(row => [row.id, row])));
  const touched = new Set(), inserted = new Set();
  const reserved = new Map(fixture.buckets.map(({ owner, rows }) =>
    [owner.id, new Set(rows.map(row => row.signature_hash))]));
  let enriched = 0, withNote = 0, corrected = 0;
  for (const entry of packet.changes) {
    if (entry?.kind === "enrich") {
      shape(entry, ["kind", "ownerId", "rowId", "beforeRowSha", "ratio", "componentNote"], "enrichment");
      const bucket = buckets.get(entry.ownerId), row = rows.get(entry.rowId);
      ensure(bucket && row?.ingredient_id === entry.ownerId && row.ratio === "" &&
        fingerprint(row) === entry.beforeRowSha &&
        !touched.has(row.id) && string(entry.ratio, 160) && norm(entry.ratio),
      "Wrong, repeated, stale, or nonblank enrichment target");
      const index = bucket.rows.findIndex(candidate => candidate.id === row.id);
      if (entry.componentNote !== null) {
        const note = entry.componentNote;
        shape(note, ["item", "note"], "component note");
        ensure(string(note.item, 256) && norm(note.item) && string(note.note, 1024) &&
          norm(note.note) && (row.components.length === 0 ||
          (row.components.length === 1 && row.components[0].item === note.item &&
            !Object.hasOwn(row.components[0], "amount") && row.components[0].note === "")),
        "Component note would alter existing component evidence");
        bucket.rows[index].components = [structuredClone(note)];
        withNote++;
      }
      bucket.rows[index].ratio = entry.ratio;
      touched.add(row.id);
      enriched++;
    } else if (supportsCorrection && entry?.kind === "correct") {
      shape(entry, ["kind", "ownerId", "rowId", "beforeRowSha", "replacement"], "correction");
      const bucket = buckets.get(entry.ownerId), row = rows.get(entry.rowId);
      ensure(bucket && row?.ingredient_id === entry.ownerId && !touched.has(row.id) &&
        fingerprint(row) === entry.beforeRowSha, "Wrong, repeated, or stale correction target");
      const replacement = entry.replacement;
      shape(replacement, ["text", "ratio", "components", "method"], "replacement");
      ensure(string(replacement.text, 256) && norm(replacement.text), "Invalid correction label");
      const signature = norm(replacement.text) + (row.context ? ` | ${norm(row.context)}` : "");
      const signature_hash = sha(signature);
      const candidate = { ...row, ...structuredClone(replacement), signature, signature_hash };
      checkRow(candidate, bucket.owner.id, true);
      ensure(norm(candidate.ratio) && candidate.components.length > 0 &&
        candidate.components.every(c => Object.hasOwn(c, "amount")),
      "Correction must contain a ratio and measured components");
      // Reserve all original keys as well as new keys, even after a correction frees a key.
      // This avoids inter-operation dependencies that make reversing a batch order-sensitive.
      const keys = reserved.get(bucket.owner.id);
      ensure(!keys.has(signature_hash), "Correction destination was already reserved");
      keys.add(signature_hash);
      bucket.rows[bucket.rows.findIndex(target => target.id === row.id)] = candidate;
      touched.add(row.id);
      corrected++;
    } else {
      shape(entry, ["kind", "row"], "insertion");
      ensure(entry.kind === "insert", "Unknown fixture change");
      const row = entry.row, bucket = buckets.get(row?.ingredient_id);
      ensure(bucket, "Unknown fixture insert owner");
      checkRow(row, bucket.owner.id, false);
      const expected = norm(row.text) + (row.context ? ` | ${norm(row.context)}` : "");
      ensure(!rows.has(row.id) && !inserted.has(row.id) && norm(row.ratio) &&
        row.signature === expected && row.components.length > 0 &&
        row.diet_tags.length === 0 && row.allergen_flags.length === 0 &&
        !reserved.get(bucket.owner.id).has(row.signature_hash),
      "Colliding or unsupported fixture insert");
      ensure(bucket.rows.length < MAX && rows.size + inserted.size < MAX,
        "Projected fixture row limit exceeded");
      inserted.add(row.id);
      reserved.get(bucket.owner.id).add(row.signature_hash);
      bucket.rows.push(structuredClone(row));
    }
  }
  const proof = { version: supportsCorrection ? "che13-synthetic-mixed-proof-v2" : "che13-synthetic-mixed-proof-v1", ...pins, enriched, withNote,
    ...(supportsCorrection ? { corrected } : {}),
    inserted: inserted.size, projectedSha: fingerprint(next), writes: 0,
    productionAuthority: false, liveAttestation: false };
  return { proof: { ...proof, receiptSha: fingerprint(proof) }, projected: next };
}

/** Verify a separately supplied synthetic postimage. Never treats the plan as execution. */
export function verifyFixtureObservation(fixture, packet, pins, observed) {
  const { proof, projected } = planMixedFixture(fixture, packet, pins);
  checkFixture(observed);
  const sanitized = structuredClone(observed);
  const inserted = new Set(packet.changes.filter(change => change.kind === "insert").map(change => change.row.id));
  for (const bucket of sanitized.buckets) for (const row of bucket.rows)
    if (inserted.has(row.id)) delete row.created_at;
  ensure(same(sanitized, projected), "Fixture observation differs from exact projection");
  return { planReceiptSha: proof.receiptSha, observedSha: fingerprint(observed),
    syntheticMatch: true, liveAttestation: false, productionAuthority: false };
}
