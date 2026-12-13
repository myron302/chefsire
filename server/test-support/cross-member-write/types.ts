/**
 * The shapes shared by cross-member-write.postgres.test.ts and its case modules (catering, drinks, member, planning). One module per area so the
 * cases stay readable; the suite itself owns the database, the app, the checks and the ledger (X0).
 */
import type pg from "pg";
import type { Holds } from "../relation-proof";

/** owner: whose rows are aimed at. other: a signed-in member with no relation to them. customer: the other party on the owner's catering
 * booking, who may see some of it and must change none of the provider's. creator: someone the owner follows or engages with. staff: the
 * suite's one staff member (INTERNAL_ADMIN_EMAILS, verified), the owner of staff-only moderation writes and never an attacker's identity. */
export type Who = "owner" | "other" | "customer" | "creator" | "staff";

export type Attempt = {
  as: Who;
  /** Defaults to the case's URL. */
  url?: string;
  /** Defaults to the case's body -- the very body the owner's control call then succeeds with. */
  body?: unknown;
  status: number;
  why?: string;
  /** Tables this attempt may change. Only for an attempt that writes the ATTACKER's own row (e.g. their own bundle), never the owner's. */
  touches?: string[];
  /** Required for every identity but "other": the relation this caller holds to the row, proved on the fixture (relation-proof.ts). */
  holds?: Holds;
};

export type Seeded = {
  url: string;
  /** A body that changes the probed row when its owner sends it. Every attempt sends it too unless it says otherwise. */
  body: unknown;
  /** The row or rows the write would change, as JSON, so "unchanged" means byte-identical. Must be non-empty. */
  probe: () => Promise<string>;
  attempts: Attempt[];
  /** Whose row it is, if not "owner". */
  owner?: Who;
};

export type Case = {
  seed: () => Promise<Seeded>;
  /** The owner's own call; 200 unless given. */
  ownerStatus?: number;
};

/** A key is "METHOD /path" exactly as the walk prints the path; a second case on the same route adds " #what it is" after it. */
export type Cases = Record<string, Case>;

export type Ctx = {
  U: Record<Who, string>;
  /** Shared fixture ids: booking (a confirmed catering booking, owner = provider, customer = customer). Modules may add their own. */
  f: Record<string, string>;
  local: pg.Pool;
  insert: (table: string, values: Record<string, unknown>) => Promise<Record<string, any>>;
  call: (method: string, path: string, as: Who | null, body?: unknown) => Promise<{ status: number; text: string; full?: string }>;
  rows: (sql: string, ...params: unknown[]) => () => Promise<string>;
  byId: (table: string, id: unknown) => () => Promise<string>;
  /** Whole-second now, so an updated_at the client echoes back round-trips exactly. */
  nowMs: () => Date;
  /** The optimistic-concurrency token the catering workspace and execution routes expect. */
  version: (row: Record<string, any>) => { expectedUpdatedAt: string };
  /** The other member's attempt at the same URL and body, exact status, plus any further attempts. */
  other: (status: number, extra?: Attempt[]) => Attempt[];
  uploadBookingFile: (as: Who) => Promise<string>;
};

export type CaseModule = {
  name: string;
  /** Extra shared fixture, run once after the users and the booking exist. */
  before?: (ctx: Ctx) => Promise<void>;
  cases: (ctx: Ctx) => Cases;
  /** Parameterised writes in this module's area that are not cases, each with why. */
  notSwept?: Record<string, string>;
};
