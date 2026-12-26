import { sql, type SQL } from "drizzle-orm";
import { db } from "../db/index.js";
import { accountHidden } from "./account-hidden-sql.js";
import { clubReadableToViewer } from "./club-visibility.js";

/**
 * The one visibility rule for a recipe, used by every read surface. A recipe is hidden from a viewer when either holds:
 *
 * 1. **Club origin.** `recipes.origin_club_id` says it was created for a club, and that club is not readable to the viewer (a
 *    private club: only its creator and members). Being referenced by a club post says nothing: sharing a recipe into a club
 *    neither hides it nor exposes it.
 * 2. **Its author's account.** `recipes.post_id` links it to the author's own post, and that author's content is not readable to
 *    the viewer, by the same account rule posts follow (`canViewUserContent`, lib/post-visibility.ts): the author always sees it;
 *    nobody else sees a suspended, deactivated or closed account's; a private account's is open only to approved followers (a
 *    `follows` row, which for a private account exists only once a request is accepted). Nothing in the schema records a separate
 *    consent to publish a private member's recipe, so it follows the account (GPT, #1536, 2026-12-25 20:36 ET: a conservative
 *    launch choice, not a new setting).
 *
 * A recipe with no post (imported or catalogue rows) and no club origin is visible to everyone, as before. Nothing is stored:
 * the rule is read each time, so an account going public, or a follow being accepted, shows the recipe at once.
 */
export function recipeVisibleToViewer(recipeId: SQL | string, viewerId?: string | null): SQL {
  const id = typeof recipeId === "string" ? sql`${recipeId}` : recipeId;
  const viewer = viewerId || null;
  const authorUnreadable = viewer
    ? sql`rp.user_id <> ${viewer} AND (
        ${accountHidden(sql`rp.user_id`)}
        OR (ru.is_private IS TRUE AND NOT EXISTS (SELECT 1 FROM follows rf WHERE rf.follower_id = ${viewer} AND rf.following_id = rp.user_id))
      )`
    : sql`(${accountHidden(sql`rp.user_id`)} OR ru.is_private IS TRUE)`;
  return sql`(NOT EXISTS (
    SELECT 1 FROM recipes rv
    WHERE rv.id = ${id}
      AND rv.origin_club_id IS NOT NULL
      AND NOT ${clubReadableToViewer(sql`rv.origin_club_id`, viewerId)}
  ) AND NOT EXISTS (
    SELECT 1 FROM recipes rv
    JOIN posts rp ON rp.id = rv.post_id
    JOIN users ru ON ru.id = rp.user_id
    WHERE rv.id = ${id}
      AND ${authorUnreadable}
  ))`;
}

/**
 * Existing recipe ids from `ids` that this viewer may see. `executor` lets a caller holding a transaction run the check inside it,
 * so the answer is read under that transaction's locks and does not need a second pool connection while the first is held.
 */
export async function filterVisibleRecipeIds(
  ids: string[],
  viewerId?: string | null,
  executor: { execute: (query: SQL) => Promise<unknown> } = db,
): Promise<Set<string>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (!unique.length) return new Set();
  const result = await executor.execute(sql`
    SELECT r.id FROM recipes r
    WHERE r.id IN (${sql.join(unique.map((id) => sql`${id}`), sql`, `)}) AND ${recipeVisibleToViewer(sql`r.id`, viewerId)}
  `);
  return new Set(((result as any).rows ?? []).map((row: any) => String(row.id)));
}

export async function canViewRecipe(recipeId: string, viewerId?: string | null): Promise<boolean> {
  return (await filterVisibleRecipeIds([recipeId], viewerId)).has(recipeId);
}

/**
 * Classify recipe references by what the DATABASE says, never by how the id looks.
 *
 * Only ids that match a row in `recipes` appear in the result (`visible` or `hidden` for this viewer). Any other value -- an
 * external provider reference such as `mealdb_123`, or garbage -- is absent, i.e. "not a local recipe". An id cannot be disguised
 * as external to dodge this: a private local recipe's real id matches its row whatever label the client attaches to it.
 */
export async function classifyLocalRecipeRefs(ids: string[], viewerId?: string | null): Promise<Map<string, "visible" | "hidden">> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  const out = new Map<string, "visible" | "hidden">();
  if (!unique.length) return out;
  const result = await db.execute(sql`
    SELECT r.id, ${recipeVisibleToViewer(sql`r.id`, viewerId)} AS visible FROM recipes r
    WHERE r.id IN (${sql.join(unique.map((id) => sql`${id}`), sql`, `)})
  `);
  for (const row of ((result as any).rows ?? []) as Array<{ id: string; visible: boolean }>) {
    out.set(String(row.id), row.visible ? "visible" : "hidden");
  }
  return out;
}

export const UNAVAILABLE_RECIPE_NAME = "Recipe unavailable";

/**
 * Reader-time redaction for planner entries hydrated with a joined recipe. If the reader may no longer (or never could) see the
 * recipe, the entry keeps its slot and the numbers the planner owner typed in, but loses the recipe row, the recipe link, the
 * name (which was copied from the recipe title) and any stored item list. Entries with no recipe pass through untouched.
 */
export async function redactUnavailableRecipes<T extends { recipe?: any; recipeId?: string | null }>(entries: T[], viewerId?: string | null): Promise<Array<T & { recipeUnavailable?: true }>> {
  const refs = entries.map((entry) => entry.recipe?.id ?? entry.recipeId).filter(Boolean) as string[];
  if (!refs.length) return entries;
  const visible = await filterVisibleRecipeIds(refs, viewerId);
  return entries.map((entry) => {
    const ref = entry.recipe?.id ?? entry.recipeId;
    if (!ref || visible.has(ref)) return entry;
    return { ...entry, recipe: null, recipeId: null, customName: UNAVAILABLE_RECIPE_NAME, mealItems: null, recipeUnavailable: true as const };
  });
}
