import { fingerprint, planMixedFixture, verifyFixtureObservation } from "./che13-mixed-fixture-plan.mjs";

const requireFixture = (ok, message) => { if (!ok) throw new Error(message); };
const clone = structuredClone;
const equals = (left, right) => fingerprint(left) === fingerprint(right);
const states = new WeakMap();
const receiptVersion = "che13-synthetic-pending-v1";

/** An in-memory transaction harness. It accepts no connections, URLs, files, or production adapters. */
export function createMixedMemoryFixture(initial) {
  const handle = Object.freeze({});
  states.set(handle, { current: clone(initial), receipts: new Map(), locked: false,
    receiptAttempts: new Set(), planAttempts: new Set(), observedApplied: new Map() });
  return handle;
}

const get = handle => {
  const state = states.get(handle);
  requireFixture(state, "Unrecognized synthetic fixture handle");
  return state;
};

export function readMixedMemoryFixture(handle) {
  return clone(get(handle).current);
}

/** Reserve one receipt ID, stage a complete projection, and model loss of a commit acknowledgement. */
export function rehearseMixedMemoryTransaction(handle, packet, pins, options) {
  const state = get(handle);
  requireFixture(options && Object.keys(options).every(k =>
    ["receiptId", "clock", "fault", "probe"].includes(k)) &&
    typeof options.receiptId === "string" && /^fixture-[a-z0-9-]{1,64}$/.test(options.receiptId) &&
    typeof options.clock === "function" &&
    [undefined, "pending-persistence", "before-commit", "commit-reply-lost", "rollback-reply-lost"].includes(options.fault) &&
    (options.probe === undefined || typeof options.probe === "function"), "Invalid fixture rehearsal options");
  const { receiptId, clock, fault, probe } = options;
  requireFixture(!state.locked, "Fixture lock contended");
  requireFixture(!state.receiptAttempts.has(receiptId), "Fixture receipt ID already attempted");
  state.locked = true;
  try {
    const before = clone(state.current);
    const { projected, proof } = planMixedFixture(before, packet, pins);
    requireFixture(!state.planAttempts.has(proof.receiptSha), "Fixture plan already attempted");
    const archived = clone({ packet, pins });
    state.receiptAttempts.add(receiptId);
    state.planAttempts.add(proof.receiptSha);
    for (const b of projected.buckets) for (const row of b.rows)
      if (!Object.hasOwn(row, "created_at")) row.created_at = clock(row.id);
    const verification = verifyFixtureObservation(before, archived.packet, archived.pins, projected);
    if (probe) probe();
    if (fault === "pending-persistence") throw new Error("Simulated fixture pending persistence failure");
    const pending = {
      version: receiptVersion, receiptId, beforeSha: fingerprint(before), afterSha: fingerprint(projected),
      planReceiptSha: verification.planReceiptSha, productionAuthority: false,
    };
    const pendingSha = fingerprint(pending);
    state.receipts.set(receiptId, { pending: {...pending, pendingSha}, before, after: projected, restored: false });
    if (fault === "before-commit") throw new Error("Simulated fixture failure before commit");
    // A dropped response does not say which state the separately observed target is in.
    if (fault !== "rollback-reply-lost") state.current = clone(projected);
    return { receiptId, pendingSha,
      outcome: fault?.endsWith("reply-lost") ? "unknown" : "commit-acknowledged",
      productionAuthority: false };
  } finally {
    state.locked = false;
  }
}

/** Reconciliation never writes rows and never retries a write with an unknown result. */
export function observeMixedMemoryReceipt(handle, receiptId) {
  const state = get(handle);
  requireFixture(!state.locked, "Fixture lock contended");
  const entry = state.receipts.get(receiptId);
  if (!entry) return { status: "missing-pending", retry: false, productionAuthority: false };
  const { pending, before, after, restored } = entry;
  const observedSha = fingerprint(state.current);
  const status = restored ? (equals(state.current,before) ? "restored" : "drift")
    : equals(state.current,after) ? "exact-after"
    : equals(state.current,before) ? "exact-before" : "drift";
  const observation = { receiptId, pendingSha: pending.pendingSha, observedSha, status,
    retry: false, productionAuthority: false };
  if (status === "exact-after") {
    const applied = { ...observation, appliedSha: fingerprint(observation) };
    state.observedApplied.set(receiptId, applied.appliedSha);
    return applied;
  }
  return observation;
}

/** Inverse refuses later drift, forged or pending-only proofs, and repeated restore. */
export function restoreMixedMemoryFixture(handle, observation) {
  const state = get(handle);
  requireFixture(!state.locked, "Fixture lock contended");
  requireFixture(observation?.status === "exact-after", "Exact applied fixture observation required");
  const { appliedSha, ...body } = observation;
  const entry = state.receipts.get(body.receiptId);
  requireFixture(entry && !entry.restored && state.observedApplied.get(body.receiptId) === appliedSha &&
    fingerprint(body) === appliedSha && body.pendingSha === entry.pending.pendingSha &&
    body.observedSha === entry.pending.afterSha, "Wrong, forged, or replayed fixture observation");
  requireFixture(equals(state.current, entry.after), "Fixture drift prevents inverse");
  state.locked = true;
  try {
    state.current = clone(entry.before);
    entry.restored = true;
    state.observedApplied.delete(body.receiptId);
    return { status: "restored", beforeSha: entry.pending.beforeSha, productionAuthority: false };
  } finally {
    state.locked = false;
  }
}
