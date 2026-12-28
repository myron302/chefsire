import { requireWeddingTier } from "../lib/wedding-entitlement";
import { typedExternalHttpLink } from "../../shared/external-link";
import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { requireAuth } from "../middleware/auth";
import { hideServerError } from "../lib/server-error";

const router = Router();

type RegistryLink = {
  id: number;
  name: string;
  url: string;
  icon: string;
};

const DEFAULT_REGISTRY_LINKS: RegistryLink[] = [
  { id: 1, name: "Amazon", url: "", icon: "🎁" },
  { id: 2, name: "Target", url: "", icon: "🎯" },
  { id: 3, name: "Zola", url: "", icon: "💑" },
];

async function ensureWeddingRegistryLinksTable() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS wedding_registry_links (
      user_id VARCHAR PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      registry_links JSONB NOT NULL DEFAULT '[]'::jsonb,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS wedding_registry_links_user_idx
      ON wedding_registry_links(user_id)
  `);
}

function parseRegistryLinksPayload(input: unknown): unknown {
  if (Array.isArray(input)) return input;
  if (typeof input === "string") {
    try {
      return JSON.parse(input);
    } catch {
      return input;
    }
  }
  return input;
}

function normalizeRegistryLinks(input: unknown): RegistryLink[] {
  if (!Array.isArray(input)) return DEFAULT_REGISTRY_LINKS;

  const normalized = input
    .filter((item) => item && typeof item === "object")
    .map((item: any, index: number) => ({
      id: Number.isFinite(Number(item.id)) ? Number(item.id) : Date.now() + index,
      name: typeof item.name === "string" && item.name.trim() ? item.name.trim().slice(0, 100) : "Registry",
      url: typeof item.url === "string" ? item.url.trim().slice(0, 2048) : "",
      icon: typeof item.icon === "string" && item.icon.trim() ? item.icon.trim().slice(0, 8) : "🎁",
    }));

  return normalized;
}

router.get("/registry-links", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ ok: false, error: "Not authenticated" });

    await ensureWeddingRegistryLinksTable();

    const result: any = await db.execute(sql`
      SELECT registry_links AS "registryLinks"
      FROM wedding_registry_links
      WHERE user_id = ${userId}
      LIMIT 1
    `);

    const row = result?.rows?.[0] ?? result?.[0] ?? null;
    const registryLinks = normalizeRegistryLinks(
      parseRegistryLinksPayload(row?.registryLinks ?? DEFAULT_REGISTRY_LINKS)
    );

    return res.json({ ok: true, registryLinks });
  } catch (error: any) {
    console.error("[wedding-registry-links] GET error:", error);
    return res.status(500).json({ ok: false, error: hideServerError(req, error, "Failed to load registry links") });
  }
});

router.post("/registry-links", requireAuth, requireWeddingTier("premium"), async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ ok: false, error: "Not authenticated" });

    await ensureWeddingRegistryLinksTable();

    const registryLinks = normalizeRegistryLinks(parseRegistryLinksPayload(req.body?.registryLinks));

    await db.execute(sql`
      INSERT INTO wedding_registry_links (user_id, registry_links, updated_at)
      VALUES (${userId}, ${JSON.stringify(registryLinks)}::jsonb, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        registry_links = EXCLUDED.registry_links,
        updated_at = NOW()
    `);

    return res.json({ ok: true, registryLinks });
  } catch (error: any) {
    console.error("[wedding-registry-links] POST error:", error);
    return res.status(500).json({ ok: false, error: hideServerError(req, error, "Failed to save registry links") });
  }
});

// An owner may remove published links even when the Wedding trial expires.
router.delete("/registry-links/:id", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ ok: false, error: "Not authenticated" });
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id)) return res.status(400).json({ ok: false, error: "Invalid registry link" });
    await ensureWeddingRegistryLinksTable();
    // Atomically remove one element from the database's current JSONB array.
    // No stale client snapshot is used; Free users cannot add or edit entries.
    const result: any = await db.execute(sql`
      UPDATE wedding_registry_links
      SET registry_links = COALESCE((
        SELECT jsonb_agg(entry ORDER BY position)
        FROM jsonb_array_elements(registry_links) WITH ORDINALITY AS items(entry, position)
        WHERE entry->>'id' <> ${String(id)}
      ), '[]'::jsonb), updated_at = NOW()
      WHERE user_id = ${userId}
      RETURNING registry_links AS "registryLinks"
    `);
    const row = result?.rows?.[0] ?? result?.[0];
    if (!row) return res.status(404).json({ ok: false, error: "Registry not found" });
    return res.json({ ok: true, registryLinks: normalizeRegistryLinks(parseRegistryLinksPayload(row.registryLinks)) });
  } catch (error) {
    console.error("[wedding-registry-links] DELETE error:", error);
    return res.status(500).json({ ok: false, error: "Failed to remove registry link" });
  }
});

router.get("/public-registry/:slug", async (req, res) => {
  try {
    const slug = String(req.params.slug || "").trim();
    if (!slug) {
      return res.status(400).json({ ok: false, error: "Registry slug is required" });
    }

    await ensureWeddingRegistryLinksTable();

    const result: any = await db.execute(sql`
      SELECT
        w.registry_links AS "registryLinks",
        u.username AS "username"
      FROM wedding_registry_links w
      INNER JOIN users u ON u.id = w.user_id
      WHERE LOWER(u.username) = LOWER(${slug}) OR w.user_id = ${slug}
      LIMIT 1
    `);

    const row = result?.rows?.[0] ?? result?.[0] ?? null;
    if (!row) {
      return res.status(404).json({ ok: false, error: "Registry not found" });
    }

    // ✅ Conflict resolved: handle JSONB that may arrive as string or array
    const registryLinks = normalizeRegistryLinks(parseRegistryLinksPayload(row.registryLinks ?? []));
    // The owner's text is kept as typed (their edit form shows it), but the PUBLIC page renders each url as a link on ChefSire's
    // origin, to anyone. So only an http(s) link leaves here, as the parser normalised it; `zola.com/x` is read as https, and a
    // `javascript:` or `data:` url, or anything else that is not a web link, is not published at all.
    const publicLinks = registryLinks.flatMap((link) => {
      const url = typedExternalHttpLink(link.url);
      return url ? [{ ...link, url }] : [];
    });

    return res.json({ ok: true, username: row.username ?? slug, registryLinks: publicLinks });
  } catch (error: any) {
    console.error("[wedding-registry-links] public GET error:", error);
    return res.status(500).json({ ok: false, error: hideServerError(req, error, "Failed to load public registry") });
  }
});

export default router;
