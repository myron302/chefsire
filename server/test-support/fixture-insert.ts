/**
 * Insert one fixture row into a real database, naming only the columns the test is about.
 *
 * Columns given are used as is; every other NOT NULL column without a default gets a plain value of its type. Moved out of
 * param-get-sweep-member.postgres.test.ts unchanged (cross-member DELETE sweep), so the suites that build rows on the production-shaped
 * database build them the same way. A table that does not exist fails loudly rather than being skipped: the database a suite builds is a
 * claim about production.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";

export function makeInsert(pool: pg.Pool) {
  const required = new Map<string, Array<{ column: string; type: string }>>();
  return async function insert(table: string, values: Record<string, unknown>): Promise<Record<string, any>> {
    if (!required.has(table)) {
      const { rows } = await pool.query(
        `SELECT column_name AS column, data_type AS type FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1 AND is_nullable = 'NO' AND column_default IS NULL`, [table]);
      if (rows.length === 0) {
        const exists = await pool.query(`SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1`, [table]);
        assert.equal(exists.rowCount, 1, `fixture table ${table} does not exist in the production-shaped database`);
      }
      required.set(table, rows);
    }
    const row: Record<string, unknown> = { ...values };
    for (const { column, type } of required.get(table)!) {
      if (column in row) continue;
      row[column] = type.includes("timestamp") || type === "date" ? new Date()
        : type === "integer" || type === "numeric" || type === "bigint" || type === "real" || type === "double precision" || type === "smallint" ? 1
        : type === "boolean" ? false
        : type === "jsonb" || type === "json" ? JSON.stringify([])
        : type === "ARRAY" ? []
        : type === "uuid" ? randomUUID()
        : `fixture-${column}`;
    }
    const columns = Object.keys(row);
    const { rows } = await pool.query(columns.length === 0 ? `INSERT INTO ${table} DEFAULT VALUES RETURNING *`
      : `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`,
      columns.length === 0 ? [] : columns.map((c) => row[c]));
    return rows[0];
  };
}
