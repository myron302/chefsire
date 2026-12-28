// server/lib/marketplace-product-slot.ts
//
// A Marketplace seller's tier limits how many ACTIVE products they hold (Free: 5). Every write that can add an active product -- a
// create, or a PUT that moves a product from inactive to active -- takes a slot here: one transaction, a transaction-scoped advisory
// lock on the seller, the count, then the write. Before 2026-12-27 the create counted and then inserted with nothing in between, so
// concurrent creates all passed, and a PUT could reactivate any number of products with no count at all
// (marketplace-product-limit L2, L4, L5).
import { sql } from "drizzle-orm";
import { db } from "../db";

export type SlotTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type SlotResult<T> = { ok: true; value: T; activeBefore: number } | { ok: false; current: number };

/**
 * Runs `write` only if the seller holds fewer than `maxProducts` active products (-1 is unlimited), serialized per seller.
 * `needsSlot` is asked inside the lock, so a write that turns out not to add an active product (re-saving one that is already
 * active) is never refused because another write took the last slot first.
 */
export async function withSellerProductSlot<T>(
  sellerId: string,
  maxProducts: number,
  write: (tx: SlotTx) => Promise<T>,
  needsSlot: (tx: SlotTx) => Promise<boolean> = async () => true,
): Promise<SlotResult<T>> {
  return db.transaction(async (tx: SlotTx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${"marketplace-products:" + sellerId}, 0))`);
    const counted = await tx.execute(sql`SELECT count(*)::int AS n FROM products WHERE seller_id = ${sellerId} AND is_active = true`);
    const current = Number((counted.rows[0] as any)?.n ?? 0);
    if (maxProducts !== -1 && current >= maxProducts && (await needsSlot(tx))) return { ok: false as const, current };
    return { ok: true as const, value: await write(tx), activeBefore: current };
  });
}
