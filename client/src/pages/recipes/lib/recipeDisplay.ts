import type { RecipeItem } from "./recipeList.types";
import { externalHttpLink } from "@shared/external-link";

/** Try hard to extract a readable instruction string */
export function extractInstructions(r: RecipeItem): string | null {
  if (r.strInstructions && typeof r.strInstructions === "string") {
    const cleaned = r.strInstructions.replace(/\s+/g, " ").trim();
    if (cleaned) return cleaned;
  }
  const direct = r.instructions ?? r.instruction ?? null;
  if (direct) {
    const s = Array.isArray(direct) ? direct.filter(Boolean).join(" ") : String(direct);
    const cleaned = s.replace(/\s+/g, " ").trim();
    if (cleaned) return cleaned;
  }
  if (Array.isArray(r.steps) && r.steps.length) {
    const got = r.steps
      .map((s: any) => (typeof s === "string" ? s : s?.step ?? ""))
      .filter(Boolean)
      .join(" ");
    const cleaned = got.replace(/\s+/g, " ").trim();
    if (cleaned) return cleaned;
  }
  if (Array.isArray(r.analyzedInstructions) && r.analyzedInstructions.length) {
    const parts: string[] = [];
    for (const blk of r.analyzedInstructions) {
      if (Array.isArray(blk.steps)) {
        for (const st of blk.steps) {
          if (st?.step) parts.push(st.step);
        }
      }
    }
    const cleaned = parts.join(" ").replace(/\s+/g, " ").trim();
    if (cleaned) return cleaned;
  }
  return null;
}

/** Trim instruction text for card preview */
export function getInstructionPreview(r: RecipeItem, maxLen = 220): string | null {
  let text = extractInstructions(r);
  if (!text) return null;
  text = text.replace(/(?:^\d+\.\s*)+/g, "").trim();
  if (text.length > maxLen) text = text.slice(0, maxLen - 1).trimEnd() + "…";
  return text;
}

/** Choose best image field */
export function getImage(r: RecipeItem): string | null {
  return r.image || r.imageUrl || r.thumbnail || null;
}

/**
 * The recipe's own source address, when it has one that is a web link; otherwise null.
 *
 * It used to fall back to a Google search for the title, which the modal then labelled "View Original Source". No reader of a
 * recipe returns a source address today, so EVERY "original source" link was that search (GPT, #1536, 2026-12-20 11:36 ET). A
 * search is not a source: with no real address there is no link.
 */
export function getSourceUrl(r: RecipeItem): string | null {
  const candidates = [
    r.sourceUrl,
    r.sourceURL,
    r.source_link,
    r.url,
    r.source && /^https?:\/\//i.test(r.source) ? r.source : null,
  ]
    // A member's recipe can carry any text here; only a web link is rendered as one.
    .map((candidate) => externalHttpLink(candidate))
    .filter(Boolean) as string[];
  return candidates[0] ?? null;
}

export function getSourceLabel(r: RecipeItem): string {
  if (r.source === "chefsire") return "ChefSire";
  if (r.source === "external") return "External";
  if (r.source === "all") return "ChefSire + External";
  return "External";
}
