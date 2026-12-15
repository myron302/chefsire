// server/routes/substitutions.ts
import "../lib/load-env";
import { createHash } from "node:crypto";
import { Router, Request, Response } from "express";

import type { drizzle } from "drizzle-orm/neon-serverless";
import { db as sharedDb } from "../db";
import { and, eq, sql } from "drizzle-orm";
import {
  substitutionIngredients,
  substitutions,
} from "../../shared/schema.js";
import {
  rankSubstitutions,
  tierSubstitutions,
} from "../lib/substitution-ranking.js";

import {
  COOK_DIET_TAGS, COOK_QUERY_MAX, COOK_SUGGESTION_CANDIDATES,
  parseCookDietTags, normalizeCookIngredient, cookIngredientFallback, escapeCookLike, suggestCookIngredient, dedupeCookRows, reviewedCookDisplayLabel,
} from "../lib/substitution-cook-search.js";

const router = Router();
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const MAX_SCAN_LIMIT = 500;
const MIN_RANKING_WINDOW = 50;
const INGREDIENT_CACHE_TTL_MS = 60_000;
const INGREDIENT_CACHE_MAX_ENTRIES = 300;

// The shared pool from server/db, never a second one. This router used to construct its own Neon pool from DATABASE_URL,
// which had no "error" listener: an idle connection dropped by Neon or the network emitted "error" with nobody listening,
// Node raised it as an uncaught exception, and server/index.ts exits on those -- so any substitution search followed by
// a Neon suspend restarted the site. It also lacked the shared pool's connection timeout, its `max: 5` and its sslmode,
// and it was a second default-sized pool against Neon's connection limit. server/db/index.ts owns all of that, and
// substitutions-pool-idle-drop.postgres.test.ts proves this router survives an idle drop. Null without DATABASE_URL,
// exactly as before, so every route still answers 503 then.
const db: ReturnType<typeof drizzle> | null = (sharedDb as unknown as ReturnType<typeof drizzle> | null) ?? null;

type IngredientLookupRow = {
  id: string;
  ingredient: string;
  aliases: string[];
};

const ingredientLookupCache = new Map<
  string,
  { expiresAt: number; value: IngredientLookupRow | null }
>();

function normalizeIngredientLookup(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function upsertIngredientCache(
  cacheKey: string,
  value: IngredientLookupRow | null
): IngredientLookupRow | null {
  if (ingredientLookupCache.size >= INGREDIENT_CACHE_MAX_ENTRIES) {
    const oldestKey = ingredientLookupCache.keys().next().value;
    if (oldestKey) ingredientLookupCache.delete(oldestKey);
  }
  ingredientLookupCache.set(cacheKey, {
    value,
    expiresAt: Date.now() + INGREDIENT_CACHE_TTL_MS,
  });
  return value;
}

async function resolveIngredientLookup(
  dbClient: NonNullable<typeof db>,
  ingredientRaw: string | undefined
): Promise<IngredientLookupRow | null> {
  const cacheKey = normalizeIngredientLookup(ingredientRaw);
  if (!cacheKey) return null;

  const cached = ingredientLookupCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  if (cached) ingredientLookupCache.delete(cacheKey);

  const rows = await dbClient
    .select({
      id: substitutionIngredients.id,
      ingredient: substitutionIngredients.ingredient,
      aliases: substitutionIngredients.aliases,
    })
    .from(substitutionIngredients)
    .where(sql`lower(${substitutionIngredients.ingredient}) = ${cacheKey}`)
    .limit(1);

  return upsertIngredientCache(cacheKey, rows[0] ?? null);
}

const COOK_SECTION_LIMIT = 24;
const COOK_SOURCE_WINDOW = 100;
const COOK_PAGED_SOURCE_CAP = 1024;
const COOK_CURSOR = /^([1-9][0-9]{0,3})\.([a-f0-9]{64})$/;

function cookPageDigest(query: string, diet: string[], displayed: unknown[]) {
  return createHash("sha256").update(JSON.stringify([query, diet, displayed])).digest("hex");
}
let cookDietCache: { expiresAt: number; options: string[] } | undefined;

async function getCookDietOptions(dbClient: NonNullable<typeof db>): Promise<string[]> {
  if (cookDietCache && cookDietCache.expiresAt > Date.now()) return cookDietCache.options;
  const available = await dbClient.execute<{ tag: string }>(sql`
    SELECT candidate.tag FROM (VALUES ${sql.join(COOK_DIET_TAGS.map((tag) => sql`(${tag}::text)`), sql`, `)}) AS candidate(tag)
    WHERE EXISTS (
      SELECT 1 FROM ${substitutions}
      WHERE ${substitutions.dietTags} ? candidate.tag
    )
  `);
  const found = new Set(available.rows.map((row) => row.tag));
  const options = COOK_DIET_TAGS.filter((tag) => found.has(tag));
  cookDietCache = { expiresAt: Date.now() + 60_000, options };
  return options;
}

function cookRowWindow() {
  return {
    id: substitutions.id,
    ingredientId: substitutions.ingredientId,
    ingredient: substitutionIngredients.ingredient,
    aliases: substitutionIngredients.aliases,
    text: substitutions.text,
    components: substitutions.components,
    method: substitutions.method,
    ratio: substitutions.ratio,
    context: substitutions.context,
    dietTags: substitutions.dietTags,
    allergenFlags: substitutions.allergenFlags,
    provenance: substitutions.provenance,
  };
}

// This opt-in response leaves legacy consumers and pagination unchanged.
export async function findCookSwaps(dbClient: NonNullable<typeof db>, req: Request, res: Response) {
  if (typeof req.query.q !== "string" || req.query.q.length > COOK_QUERY_MAX) {
    return res.status(400).json({ error: "Enter an ingredient name up to 80 characters." });
  }
  const query = normalizeCookIngredient(req.query.q);
  if (query.length < 2) return res.status(400).json({ error: "Enter at least two characters." });
  const diet = parseCookDietTags(req.query.diet);
  if (!diet) return res.status(400).json({ error: "Unknown dietary tag." });
  const paged = req.query.directPages === "1";
  let offset = 0;
  let previousDigest: string | undefined;
  if (req.query.directCursor !== undefined) {
    const cursor = paged && typeof req.query.directCursor === "string" && COOK_CURSOR.exec(req.query.directCursor);
    if (!cursor || Number(cursor[1]) >= COOK_PAGED_SOURCE_CAP || Number(cursor[1]) % COOK_SECTION_LIMIT !== 0) {
      return res.status(400).json({ error: "Invalid direct swap page." });
    }
    offset = Number(cursor[1]);
    previousDigest = cursor[2];
  }
  const needle = "%" + escapeCookLike(query) + "%";
  const baseName = sql`regexp_replace(lower(btrim(${substitutionIngredients.ingredient})), '[[:space:]]+', ' ', 'g')`;
  // Keep aliases explicit: stemming can conflate distinct cooking ingredients.
  const fallback = cookIngredientFallback(query);
  const tagged = diet.length ? sql`${substitutions.dietTags} @> ${JSON.stringify(diet)}::jsonb` : undefined;
  const hasAmount = sql`(NULLIF(btrim(${substitutions.ratio}), '') IS NOT NULL OR jsonb_path_exists(${substitutions.components}, '$[*] ? (@.amount != null && exists(@.amount))'))`;
  const hasMethod = sql`${substitutions.method} <> '{}'::jsonb`;
  const imported = sql`${substitutions.provenance} @> '[{"source":"substitution_pairs.json"}]'::jsonb`;
  const group = (await dbClient
    .select({ ingredient: substitutionIngredients.ingredient, normalized: sql<string>`${baseName}` })
    .from(substitutionIngredients)
    .where(sql`${baseName} IN (${query}, ${fallback})`)
    .orderBy(sql`CASE WHEN ${baseName} = ${query} THEN 0 ELSE 1 END`, substitutionIngredients.ingredient, substitutionIngredients.id)
    .limit(1))[0];
  const displayLabel = reviewedCookDisplayLabel(group?.normalized);
  const sameSource = sql`${baseName} = ${group?.normalized ?? query}`;
  // The generic catalog group currently has these two reviewed ripe-use options.
  // Do not borrow future options (or broader related results) for this qualifier.
  const reviewedRipeFallback = query === "ripe bael fruit" && group?.normalized === "bael fruit";
  const displayText = sql`lower(btrim(${substitutions.text}))`;
  const direct = reviewedRipeFallback
    ? sql`(${sameSource}
       AND ${displayText} IN ('ripe mangosteen segments', 'ripe peeled litchis')
       AND ${substitutions.signature} = ${displayText}
       AND ${substitutions.context} = ''
       AND ${substitutions.components} = '[]'::jsonb
       AND ${substitutions.method} = '{}'::jsonb)`
    : sameSource;
  const relatedTo = (pattern: string) => sql`(${substitutionIngredients.ingredient} ILIKE ${pattern} OR ${substitutions.text} ILIKE ${pattern})`;
  const directOrRelated = !reviewedRipeFallback && group && group.normalized !== query
    ? sql`(${relatedTo(needle)} OR ${relatedTo("%" + escapeCookLike(group.normalized) + "%")})`
    : relatedTo(needle);
  const priority = sql<number>`CASE WHEN ${hasAmount} THEN 0 WHEN ${hasMethod} THEN 1 ELSE 2 END`;
  const originPriority = sql<number>`CASE WHEN ${imported} THEN 1 ELSE 0 END`;
  // Two imported buttermilk headlines describe the same recipe and differ only
  // in how 1 is printed. Keep all other formulation fields in the DB identity.
  // Static SQL literals keep DISTINCT ON and ORDER BY structurally identical;
  // separately generated bind slots would not compare equal in PostgreSQL.
  const formatOnlyCopy = sql`(${baseName} = 'buttermilk' AND
    ${displayText} = '1.0 cup milk + 1.0 tablespoon lemon juice or white vinegar, stand for 5–10 min (baking)')`;
  const sameFormulation = [
    baseName, sql`CASE WHEN ${formatOnlyCopy} THEN
      '1 cup milk + 1 tablespoon lemon juice or white vinegar, stand for 5–10 min (baking)'
      ELSE ${displayText} END`,
    sql`lower(btrim(coalesce(${substitutions.context}, '')))`,
    sql`lower(btrim(coalesce(${substitutions.ratio}, '')))`,
    substitutions.components, substitutions.method,
    sql`ARRAY(SELECT jsonb_array_elements_text(${substitutions.dietTags}) ORDER BY 1)`,
    sql`ARRAY(SELECT jsonb_array_elements_text(${substitutions.allergenFlags}) ORDER BY 1)`,
  ];
  const loadRows = (where: ReturnType<typeof and>, limit = COOK_SOURCE_WINDOW) => {
    const candidates = dbClient.selectDistinctOn(sameFormulation, {
      ...cookRowWindow(),
      sourceSort: baseName.as("cook_source_sort"),
      priority: priority.as("cook_priority"),
      originPriority: originPriority.as("cook_origin_priority"),
    })
      .from(substitutions)
      .innerJoin(substitutionIngredients, eq(substitutions.ingredientId, substitutionIngredients.id))
      .where(where)
      // Collapse copies before the cap. Within identical formulations prefer the curated row.
      .orderBy(...sameFormulation, priority, originPriority, formatOnlyCopy, substitutions.id)
      .as("cook_display_candidates");
    return dbClient.select({
      id: candidates.id, ingredientId: candidates.ingredientId, ingredient: candidates.ingredient,
      aliases: candidates.aliases, text: candidates.text, components: candidates.components,
      method: candidates.method, ratio: candidates.ratio, context: candidates.context,
      dietTags: candidates.dietTags, allergenFlags: candidates.allergenFlags, provenance: candidates.provenance,
    }).from(candidates).orderBy(
      candidates.priority, candidates.originPriority, candidates.sourceSort, candidates.text, candidates.id,
    ).limit(limit);
  };

  async function loadDirectPage() {
    let limit = paged
      ? Math.min(COOK_PAGED_SOURCE_CAP + 1, Math.max(COOK_SOURCE_WINDOW, offset + COOK_SECTION_LIMIT + 1))
      : COOK_SOURCE_WINDOW;
    while (true) {
      const rows = await loadRows(and(direct, tagged), limit);
      const scanCapped = rows.length > COOK_PAGED_SOURCE_CAP;
      const distinct = dedupeCookRows(scanCapped ? rows.slice(0, COOK_PAGED_SOURCE_CAP) : rows);
      const end = offset + COOK_SECTION_LIMIT;
      if (!paged || rows.length < limit || distinct.length > end || limit > COOK_PAGED_SOURCE_CAP) {
        if (previousDigest && (distinct.length < offset || previousDigest !== cookPageDigest(query, diet, distinct.slice(0, offset)))) return null;
        const nextCursor = paged && distinct.length > end ? `${end}.${cookPageDigest(query, diet, distinct.slice(0, end))}` : null;
        // Keep digests, ranking and membership on the original row values.
        // Only the returned label is corrected, on the first and later pages.
        const pageRows = distinct.slice(offset, end);
        return {
          direct: displayLabel ? pageRows.map((row) => ({ ...row, ingredient: displayLabel })) : pageRows,
          directPage: { nextCursor, limited: scanCapped && !nextCursor },
        };
      }
      // SQL collapses exact forms first, but JS also handles display-equivalent
      // whitespace and Unicode. Expand only if that second pass hides the lookahead.
      limit = Math.min(COOK_PAGED_SOURCE_CAP + 1, limit * 2);
    }
  }

  if (previousDigest) {
    const page = await loadDirectPage();
    if (!page) return res.status(409).json({ error: "Direct swaps changed. Restart the search." });
    return res.json(page);
  }

  const [page, relatedRows, supportedDietTags] = await Promise.all([
    loadDirectPage(),
    loadRows(and(sql`NOT (${sameSource})`, directOrRelated, tagged)),
    getCookDietOptions(dbClient),
  ]);
  if (!page) return res.status(409).json({ error: "Direct swaps changed. Restart the search." });

  let suggestion: string | null = null;
  if (!group && /^[a-z][a-z ]{4,39}$/.test(query)) {
    const candidates = await dbClient.selectDistinct({ ingredient: baseName }).from(substitutionIngredients)
      .where(and(
        sql`${baseName} LIKE ${query.slice(0, 2) + "%"}`,
        sql`char_length(${baseName}) BETWEEN ${query.length - 1} AND ${query.length + 1}`
      ))
      .orderBy(baseName)
      .limit(COOK_SUGGESTION_CANDIDATES + 1);
    if (candidates.length <= COOK_SUGGESTION_CANDIDATES)
      suggestion = suggestCookIngredient(query, candidates.map((row) => String(row.ingredient)));
  }

  return res.json({
    ingredient: reviewedRipeFallback ? "Ripe bael fruit" : displayLabel ?? group?.ingredient ?? null,
    direct: page.direct,
    ...(paged ? { directPage: page.directPage } : {}),
    related: dedupeCookRows(relatedRows).slice(0, COOK_SECTION_LIMIT),
    suggestion,
    supportedDietTags,
  });
}

/**
 * GET /api/substitutions
 *
 * Query params:
 *  - q: free text search (ingredient name or substitution text)
 *  - ingredient: exact ingredient filter (e.g. "Buttermilk")
 *  - context: ranking context hint (e.g. "baking", "dairy", "seasoning", "general")
 *  - limit: number (default 10, max 100)
 *  - offset: number (default 0)
 */
router.get("/", async (req: Request, res: Response) => {
  if (!db) {
    return res.status(503).json({
      error: "SERVICE_UNAVAILABLE",
      message:
        "Substitutions DB not configured. Set DATABASE_URL in server/.env or Plesk → Node.js → Environment Variables.",
    });
  }

  const startedAt = process.hrtime.bigint();
  try {
    if (req.query.view === "cook") return await findCookSwaps(db, req, res);
    const q = (req.query.q as string | undefined)?.trim();
    const ingredientFilter = (req.query.ingredient as string | undefined)?.trim();
    const normalizedIngredientFilter = normalizeIngredientLookup(ingredientFilter);
    const context = (req.query.context as string | undefined)?.trim();
    const limit = Math.min(
      Math.max(parseInt(String(req.query.limit ?? String(DEFAULT_LIMIT)), 10) || DEFAULT_LIMIT, 1),
      MAX_LIMIT
    );
    const offset = Math.max(parseInt(String(req.query.offset ?? "0"), 10) || 0, 0);
    const ingredientLookup = normalizedIngredientFilter
      ? await resolveIngredientLookup(db, ingredientFilter)
      : null;

    const where =
      ingredientLookup && q
        ? and(
            eq(substitutions.ingredientId, ingredientLookup.id),
            sql`${substitutionIngredients.ingredient} ILIKE ${"%" + q + "%"} OR ${substitutions.text} ILIKE ${"%" + q + "%"}`
          )
        : q
        ? sql`${substitutionIngredients.ingredient} ILIKE ${"%" + q + "%"} OR ${substitutions.text} ILIKE ${"%" + q + "%"}`
        : ingredientLookup
        ? eq(substitutions.ingredientId, ingredientLookup.id)
        : normalizedIngredientFilter
        ? sql`1 = 0`
        : undefined;

    const totalRows = await db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(substitutions)
      .innerJoin(
        substitutionIngredients,
        eq(substitutions.ingredientId, substitutionIngredients.id)
      )
      .where(where as any);

    const total = totalRows[0]?.count ?? 0;

    const rows = await db
      .select({
        id: substitutions.id,
        ingredientId: substitutions.ingredientId,
        ingredient: substitutionIngredients.ingredient,
        aliases: substitutionIngredients.aliases,
        text: substitutions.text,
        components: substitutions.components,
        method: substitutions.method,
        ratio: substitutions.ratio,
        context: substitutions.context,
        dietTags: substitutions.dietTags,
        allergenFlags: substitutions.allergenFlags,
        provenance: substitutions.provenance,
      })
      .from(substitutions)
      .innerJoin(
        substitutionIngredients,
        eq(substitutions.ingredientId, substitutionIngredients.id)
      )
      .where(where as any)
      .limit(Math.min(Math.max(offset + limit, MIN_RANKING_WINDOW), MAX_SCAN_LIMIT));

    const rankedRows = rankSubstitutions(rows, { requestedContext: context });
    const pagedItems = rankedRows.slice(offset, offset + limit);
    const tiers = tierSubstitutions(rankedRows);

    res.json({ items: pagedItems, total, limit, offset, tiers });
  } catch (err: any) {
    console.error("GET /api/substitutions error:", err);
    res.status(500).json({ error: "Failed to fetch substitutions" });
  } finally {
    if (process.env.NODE_ENV === "development") {
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      console.info(`[subs] GET /api/substitutions completed in ${elapsedMs.toFixed(1)}ms`);
    }
  }
});

/**
 * GET /api/substitutions/:ingredient
 */
router.get("/:ingredient", async (req: Request, res: Response) => {
  if (!db) {
    return res.status(503).json({
      error: "SERVICE_UNAVAILABLE",
      message:
        "Substitutions DB not configured. Set DATABASE_URL in server/.env or Plesk → Node.js → Environment Variables.",
    });
  }

  const startedAt = process.hrtime.bigint();
  try {
    const name = (req.params.ingredient || "").trim();
    if (!name)
      return res.status(400).json({ error: "ingredient path param is required" });

    const ingredientLookup = await resolveIngredientLookup(db, name);
    if (!ingredientLookup) {
      return res.json({
        items: [],
        total: 0,
        tiers: { best_match: [], good_fallback: [], last_resort: [] },
      });
    }

    const rows = await db
      .select({
        id: substitutions.id,
        ingredientId: substitutions.ingredientId,
        text: substitutions.text,
        components: substitutions.components,
        method: substitutions.method,
        ratio: substitutions.ratio,
        context: substitutions.context,
        dietTags: substitutions.dietTags,
        allergenFlags: substitutions.allergenFlags,
        provenance: substitutions.provenance,
      })
      .from(substitutions)
      .where(eq(substitutions.ingredientId, ingredientLookup.id));

    const rowsWithIngredient = rows.map((row) => ({
      ...row,
      ingredient: ingredientLookup.ingredient,
      aliases: ingredientLookup.aliases,
    }));

    const rankedRows = rankSubstitutions(rowsWithIngredient);
    const tiers = tierSubstitutions(rankedRows);

    res.json({ items: rankedRows, total: rankedRows.length, tiers });
  } catch (err: any) {
    console.error("GET /api/substitutions/:ingredient error:", err);
    res.status(500).json({ error: "Failed to fetch substitutions" });
  } finally {
    if (process.env.NODE_ENV === "development") {
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      console.info(`[subs] GET /api/substitutions/:ingredient completed in ${elapsedMs.toFixed(1)}ms`);
    }
  }
});

export default router;
