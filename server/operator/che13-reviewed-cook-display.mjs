// Read-time projection primitive only. No database access, HTTP routes, key
// loading, startup flags, embedded release data, or production activation.
import { createHash, verify } from "node:crypto";
import assert from "node:assert/strict";

const REVIEWED_226 = Object.freeze({
  manifest: "152026778b161aea63248c7933af7913a5b6c0b35464d0c225d63f8069561235",
  receipt: "3855f8fcc771b5466fdd9e48900deb724f4e48dfff239000801548c5bbaaf1a8",
  before: "6797e1f11781488bde0947388a00e80c3a00165a32a3bed3bbdc610de4afcdc4",
  after: "204c1b5563f4df10a4df59da971636a024659b54ed63654171a1fc11cda0182c",
  count: 226,
  held: 7,
});
const PURPOSE = "ChefSire/Cook/exact-ratio-display/v1";
const OBSERVATION_MAX_MS = 30_000;
const APPROVAL_MAX_MS = 7 * 24 * 60 * 60 * 1_000;
const ID = /^[A-Za-z0-9._:/-]{1,150}$/;
const NONCE = /^[A-Za-z0-9_-]{20,128}$/;
const HEX = /^[a-f0-9]{64}$/;
const hashBytes = input => createHash("sha256").update(input).digest("hex");

export function canonicalDisplayJson(input) {
  if (input === null || typeof input === "boolean" || typeof input === "string") return JSON.stringify(input);
  if (typeof input === "number" && Number.isFinite(input)) return JSON.stringify(input);
  if (Array.isArray(input)) return "[" + Array.from(input, canonicalDisplayJson).join(",") + "]";
  if (!input || typeof input !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    throw new TypeError("Display proof must use plain JSON values");
  }
  return "{" + Object.keys(input).sort().map(k => JSON.stringify(k) + ":" + canonicalDisplayJson(input[k])).join(",") + "}";
}
export const hashDisplayJson = input => hashBytes(canonicalDisplayJson(input));
const shownFields = Object.freeze({
  id: "id", ingredientId: "ingredient_id", text: "text", ratio: "ratio", context: "context",
  components: "components", method: "method", dietTags: "diet_tags", allergenFlags: "allergen_flags",
  provenance: "provenance",
});
const select = (row, source) => ({
  ...Object.fromEntries(Object.entries(shownFields).map(([app, db]) => [app, row[source ? db : app]])),
  ingredient: source ? source.ingredient : row.ingredient,
  aliases: source ? source.aliases : row.aliases,
});
const hasExactKeys = (obj, keys) => obj !== null && typeof obj === "object" && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k));
const verifyEnvelope = (envelope, keys, key) => {
  if (!hasExactKeys(envelope, ["document", "signature"]) || !hasExactKeys(envelope.document, keys) ||
      typeof envelope.signature !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(envelope.signature)) return false;
  const signature = Buffer.from(envelope.signature, "base64url");
  return signature.length === 64 && signature.toString("base64url") === envelope.signature &&
    verify(null, Buffer.from(canonicalDisplayJson(envelope.document)), key, signature);
};
const keyId = k => {
  assert(k?.type === "public" && k.asymmetricKeyType === "ed25519");
  return hashBytes(k.export({ type: "spki", format: "der" }));
};
const envelopePinKeys = ["purpose", "target", "manifest", "receipt", "before", "after", "count", "held"];

function prepareExactDisplay(pin, config) {
  const { target, manifestBytes, receipt, before, ratios, authorityPublicKey, observerPublicKey, now = Date.now } = config;
  assert(typeof target === "string" && ID.test(target));
  assert(typeof now === "function" && keyId(authorityPublicKey) !== keyId(observerPublicKey));
  assert([pin.manifest, pin.receipt, pin.before, pin.after].every(v => HEX.test(v)));
  assert(Buffer.isBuffer(manifestBytes) && hashBytes(manifestBytes) === pin.manifest);
  const parsedManifest = JSON.parse(manifestBytes.toString("utf8"));
  const held = new Set(parsedManifest.excludedRowIds);
  assert(Array.isArray(parsedManifest.excludedRowIds) && parsedManifest.excludedRowIds.length === pin.held && held.size === pin.held);
  const { receiptSha, ...proof } = receipt;
  assert(receiptSha === pin.receipt && hashDisplayJson(proof) === pin.receipt);
  assert(proof.manifestSha === pin.manifest && proof.beforeSha === pin.before && proof.afterSha === pin.after);
  assert(hashDisplayJson(before) === pin.before && Array.isArray(before.substitutions));
  assert(Array.isArray(ratios) && ratios.length === pin.count);
  const table = new Map();
  for (const item of ratios) {
    assert(hasExactKeys(item, ["id", "ratio"]) && typeof item.id === "string" && ID.test(item.id));
    assert(typeof item.ratio === "string" && item.ratio.trim() && item.ratio.length <= 160);
    assert(!table.has(item.id) && !held.has(item.id));
    table.set(item.id, item.ratio);
  }
  const scopedSources = new Set(before.sourceIds);
  assert(scopedSources.size === before.sourceIds.length);
  const sources = new Map();
  for (const source of before.ingredients) {
    if (!scopedSources.has(source.id)) continue;
    assert(!sources.has(source.id) && typeof source.ingredient === "string" && Array.isArray(source.aliases));
    sources.set(source.id, source);
  }
  assert(sources.size === scopedSources.size);
  const rows = new Map(), seenHeld = new Set(), seenTargets = new Set();
  const seen = new Set();
  const after = { ...before, substitutions: before.substitutions.map(row => {
    assert(typeof row.id === "string" && !seen.has(row.id));
    seen.add(row.id);
    const source = sources.get(row.ingredient_id);
    assert(source, "Reviewed rows must belong to complete pinned source buckets");
    rows.set(row.id, hashDisplayJson(select(row, source)));
    if (held.has(row.id)) { assert(row.ratio === ""); seenHeld.add(row.id); }
    if (!table.has(row.id)) return row;
    assert(row.ratio === "");
    seenTargets.add(row.id);
    return { ...row, ratio: table.get(row.id) };
  }) };
  assert(seenTargets.size === pin.count && seenHeld.size === pin.held && hashDisplayJson(after) === pin.after);
  const frozen = Object.freeze({ purpose: PURPOSE, target, ...pin });
  const samePin = doc => envelopePinKeys.every(k => doc[k] === frozen[k]);
  const grantKeys = [...envelopePinKeys, "kind", "operation", "from", "expires"];
  const observationKeys = [...envelopePinKeys, "kind", "operation", "nonce", "observedAt", "expires", "coherentReadOnly"];
  const deny = payload => payload;

  // Callers must obtain snapshot and the observation in the same trusted
  // read-only transaction as the mounted Cook response. The nonce is allocated
  // by that adapter, never accepted from HTTP input. No current caller exists.
  function openScope(inputs = {}) {
    try {
      const { grant, observation, snapshot, nonce } = inputs;
      if (typeof nonce !== "string" || !NONCE.test(nonce) ||
          !verifyEnvelope(grant, grantKeys, authorityPublicKey) ||
          !verifyEnvelope(observation, observationKeys, observerPublicKey)) return deny;
      const a = grant.document, o = observation.document, t = now();
      if (!samePin(a) || !samePin(o) || a.kind !== "display-approval" || o.kind !== "read-observation" ||
          typeof a.operation !== "string" || !NONCE.test(a.operation) || o.operation !== a.operation ||
          o.nonce !== nonce || o.coherentReadOnly !== true ||
          ![a.from, a.expires, o.observedAt, o.expires, t].every(Number.isSafeInteger) ||
          a.from > t || a.expires <= t || a.expires - a.from > APPROVAL_MAX_MS ||
          o.observedAt < a.from || o.observedAt > t || t - o.observedAt > OBSERVATION_MAX_MS ||
          o.expires <= t || o.expires - o.observedAt > OBSERVATION_MAX_MS ||
          hashDisplayJson(snapshot) !== pin.before) return deny;
      const expiry = Math.min(a.expires, o.expires);
      return payload => {
        try {
          const stamp = now();
          if (!Number.isSafeInteger(stamp) || stamp < t || stamp >= expiry ||
              !Array.isArray(payload?.direct) || !Array.isArray(payload?.related)) return payload;
          const shown = [...payload.direct, ...payload.related];
          if (shown.some(x => !x || (rows.has(x.id)
            ? hashDisplayJson(select(x)) !== rows.get(x.id)
            : scopedSources.has(x.ingredientId)))) return payload;
          const fill = x => table.has(x.id) ? { ...x, ratio: table.get(x.id) } : x;
          const end = now();
          if (!Number.isSafeInteger(end) || end < stamp || end >= expiry) return payload;
          return { ...payload, direct: payload.direct.map(fill), related: payload.related.map(fill) };
        } catch {
          return payload;
        }
      };
    } catch {
      return deny;
    }
  }
  return Object.freeze({ openScope });
}

export function createReviewed226CookDisplay(config) {
  return prepareExactDisplay(REVIEWED_226, config);
}

// Used only by unit tests to exercise the exact same logic with no data file.
export function createSyntheticCookDisplayFixture(pin, config) {
  assert(typeof config.target === "string" && config.target.startsWith("fixture:"));
  assert(Number.isSafeInteger(pin.count) && pin.count >= 1 && pin.count <= 226);
  assert(Number.isSafeInteger(pin.held) && pin.held >= 0 && pin.held <= 7);
  return prepareExactDisplay(Object.freeze({
    manifest: pin.manifest, receipt: pin.receipt, before: pin.before, after: pin.after, count: pin.count, held: pin.held,
  }), config);
}
