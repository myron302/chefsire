/**
 * Turns a raw `db.execute` row into the shape the client reads: snake_case columns become camelCase, and a dotted alias such as
 * `u.display_name AS "host.displayName"` becomes a nested object, `{ host: { displayName } }`.
 *
 * Why this exists: the cook-together and duets routes answered with raw rows (`room_code`, `"host.displayName"`), while
 * CookTogether.tsx and RecipeDuets.tsx read `session.roomCode`, `session.host.displayName` and `duet.duetUser.displayName`. The pages
 * could not render a single session or duet: `session.host` was undefined, so reading `.displayName[0]` threw.
 */
const camel = (key: string) => key.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());

export function shapeJoinedRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    const dot = key.indexOf(".");
    if (dot === -1) {
      out[camel(key)] = value;
      continue;
    }
    const parent = camel(key.slice(0, dot));
    const existing = out[parent];
    if (existing !== undefined && (existing === null || typeof existing !== "object")) {
      throw new Error(`shapeJoinedRow: "${key}" would nest under "${parent}", which is already a column`);
    }
    const nested = (existing ?? {}) as Record<string, unknown>;
    nested[camel(key.slice(dot + 1))] = value;
    out[parent] = nested;
  }
  return out;
}

export const shapeJoinedRows = (rows: Record<string, unknown>[]) => rows.map(shapeJoinedRow);
