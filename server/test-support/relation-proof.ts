/**
 * An attempt named after a relation must prove the fixture gives that relation.
 *
 * Why this exists. The cross-member sweeps (DELETE #1593, PATCH/PUT #1595, POST #1600) aim each write at another member's row and list the
 * callers who must be refused: a stranger ("other"), and people with a REAL relation to the row -- the booking's customer, a plan's buyer,
 * a club member, a thread participant, an invitee. Those related callers are the interesting ones: a route that checks "is this caller a
 * party?" instead of "is this caller the party allowed to do THIS?" lets them through and still refuses the stranger.
 *
 * But the relation lives in the fixture, and a fixture can quietly fail to give it. On 2026-12-11 (#1636) the PATCH sweep's meal-plan
 * "buyer" turned out to hold a purchase row whose payment_status defaulted to 'unverified' -- no entitlement at all -- so the "buyer"
 * attempt was a second stranger's attempt, and a route that let entitled buyers edit would still have passed. Nothing could see that,
 * because nothing asked whether the buyer was a buyer.
 *
 * So every attempt by an identity other than the case's stranger ("other") now carries `holds`, one of:
 *   - { relation, get, status?, shows? }: a GET the app answers `status` (default 200) to this identity and anything else to the stranger, on the
 *     case's own fixture, before any attempt runs. If the fixture stops giving the relation, the two answers match and the case fails. Where the status cannot
 *     tell the whole relation (a buyer of an order vs a buyer who PAID), `shows` tests the identity's answer for the rest. Where the GET
 *     answers both 200 (a public parent), `shows` alone may tell them apart: it must hold for the identity and NOT for the stranger.
 *   - "none": this identity claims no relation to the case's row (e.g. the suite's customer used as one more stranger).
 *   - { relation, unproved }: a relation the app gives no GET to observe, with why. Named, like notSwept, and listed by the ledger.
 * An attempt by "other" may not carry `holds`: "other" is the stranger every proof is measured against.
 */

export type Holds =
  | "none"
  | { relation: string; get: string; status?: number; shows?: Shows }
  | { relation: string; unproved: string };

/**
 * What the identity's answer must also show, when the relation is finer than the GET's status can tell: a party to AN order is not a buyer
 * who PAID for THIS product; a party to a sibling booking is not a party to one with the SAME provider (Codex, #1638). `test` gets the
 * identity's parsed JSON body and must return true.
 */
export type Shows = { what: string; test: (body: any) => boolean };

type Call = (method: string, path: string, as: any) => Promise<{ status: number; text: string; full?: string }>;

export type Ledger = { proved: number; none: number; unproved: string[] };

export const emptyLedger = (): Ledger => ({ proved: 0, none: 0, unproved: [] });

/**
 * Checks every attempt's `holds` for one seeded case and returns what is wrong, one line each. Run it after seeding and BEFORE the case's
 * probe is first read, so a proof's GET (a view counter, a table created on first use) is part of the starting state, not an attempt's.
 */
export async function proveRelations(
  key: string,
  attempts: ReadonlyArray<{ as: string; holds?: Holds }>,
  owner: string,
  call: Call,
  ledger: Ledger,
): Promise<string[]> {
  const wrong: string[] = [];
  for (const a of attempts) {
    if (a.as === "other") {
      if (a.holds !== undefined) wrong.push(`${key}: "other" is the stranger every relation is measured against and may not declare holds`);
      continue;
    }
    if (a.as === owner) continue; // the suite's own assertion rejects this attempt
    const h = a.holds;
    if (h === undefined) {
      wrong.push(`${key}: the ${a.as} attempt declares no relation -- add holds: a GET proving the relation, "none", or { relation, unproved }`);
      continue;
    }
    if (h === "none") { ledger.none += 1; continue; }
    if ("unproved" in h) {
      if (!h.relation.trim() || !h.unproved.trim()) wrong.push(`${key}: ${a.as}'s unproved relation must name the relation and say why`);
      else ledger.unproved.push(`${key}: ${a.as} as ${h.relation} -- ${h.unproved}`);
      continue;
    }
    if (!h.relation.trim()) { wrong.push(`${key}: ${a.as}'s holds names no relation`); continue; }
    const expected = h.status ?? 200;
    const mine = await call("GET", h.get, a.as);
    const stranger = await call("GET", h.get, "other");
    if (mine.status !== expected) {
      wrong.push(`${key}: ${a.as} is said to be ${h.relation}, but GET ${h.get} answers them ${mine.status}, expected ${expected}: ${mine.text} -- the fixture does not give the relation`);
    } else if (h.shows && showsIn(h.shows, mine.full ?? mine.text) !== "yes") {
      wrong.push(`${key}: GET ${h.get} answers ${a.as} ${mine.status} but does not show ${h.shows.what}: ${mine.text} -- the fixture does not give the whole relation`);
    } else if (stranger.status === expected && (!h.shows || showsIn(h.shows, stranger.full ?? stranger.text) !== "no")) {
      // Told apart by the status, or -- where both are answered alike (a public parent) -- by `shows` on the body, which must be READ and
      // come out false for the stranger: an answer that cannot be parsed, or a test that throws on it, tells nothing apart (Codex, #1640).
      const why = !h.shows ? " too" : showsIn(h.shows, stranger.full ?? stranger.text) === "yes" ? ` and shows them ${h.shows.what} too` : `, and ${h.shows.what} could not be read from their answer`;
      wrong.push(`${key}: GET ${h.get} answers the stranger ${stranger.status}${why}, so it cannot tell ${h.relation} from no relation: ${stranger.text}`);
    } else {
      ledger.proved += 1;
    }
  }
  return wrong;
}

/** "yes" or "no" only when the body parsed and the test ran; anything else is "unreadable", which proves nothing either way. */
function showsIn(shows: Shows, body: string): "yes" | "no" | "unreadable" {
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { return "unreadable"; }
  try { return shows.test(parsed) === true ? "yes" : "no"; } catch { return "unreadable"; }
}
