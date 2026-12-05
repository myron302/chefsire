import { Router } from "express";
import fetch from "node-fetch";

type PantryCandidate = {
  name: string;
  category: string;
  quantity: number;
  unit: string;
  brand?: string;
  upc?: string;
  /**
   * URL of the product image returned by OpenFoodFacts.  Not all
   * products include an image; if unavailable this field will be
   * undefined.  Consumers can use this to display a thumbnail or icon
   * alongside scanned items.
   */
  imageUrl?: string;
};

const TTL_MS = 24 * 60 * 60 * 1000;
/**
 * How long a member's scan waits for OpenFoodFacts before being told "not found" (null). There was no bound: a hung upstream held the
 * request open until the client gave up, and it made the parameterised GET sweep fail at random in CI, where the network is real
 * (#1588). Five seconds is long enough for a slow answer and short enough for someone holding a phone over a barcode.
 */
export const LOOKUP_UPSTREAM_TIMEOUT_MS = 5_000;
const OPENFOODFACTS_BASE_URL = "https://world.openfoodfacts.org";

const CATEGORY_MAP: Record<string, string> = {
  "en:fruits": "produce",
  "en:vegetables": "produce",
  "en:dairies": "dairy",
  "en:milk-and-yogurt": "dairy",
  "en:meats": "meat",
  "en:fish-and-seafood": "seafood",
  "en:cereals-and-potatoes": "grains",
  "en:spices": "spices",
  "en:beverages": "beverages",
  "en:frozen-foods": "frozen",
  "en:canned-foods": "canned",
};

function offTagsToCategory(tags?: string[]): string {
  if (!tags?.length) return "other";
  for (const tag of tags) {
    if (CATEGORY_MAP[tag]) return CATEGORY_MAP[tag];
    const prefix = Object.keys(CATEGORY_MAP).find((k) => tag.startsWith(k));
    if (prefix) return CATEGORY_MAP[prefix];
  }
  return "pantry";
}

/** The router, with its upstream and timeout injectable so a test can point it at a server that never answers. */
export function createLookupRouter(options: { baseUrl?: string; timeoutMs?: number } = {}) {
  const baseUrl = options.baseUrl ?? OPENFOODFACTS_BASE_URL;
  const timeoutMs = options.timeoutMs ?? LOOKUP_UPSTREAM_TIMEOUT_MS;
  const router = Router();
  const cache = new Map<string, { data: PantryCandidate | null; expiry: number }>();

  router.get("/:barcode", async (req, res) => {
    const { barcode } = req.params;
    if (!barcode) return res.status(400).json({ error: "barcode required" });

    const now = Date.now();
    const hit = cache.get(barcode);
    if (hit && hit.expiry > now) return res.json(hit.data);

    try {
      // Request only the fields we need from OpenFoodFacts.  Using the
      // `fields` query parameter reduces response size and makes parsing
      // explicit.  See https://world.openfoodfacts.org/data for details.
      const url = `${baseUrl}/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name,brands,image_url,quantity,categories_tags`;
      // Bounded: a timeout aborts the request and lands in the catch below, which answers null (not found) like any other failure.
      const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error("lookup failed");
      const data = await r.json();

      let candidate: PantryCandidate | null = null;

      if (data?.status === 1 && data?.product) {
        const p = data.product;
        // Prefer product_name, fallback to brand name or generic placeholder
        const name: string = p.product_name || p.brands || "Unknown product";
        const category: string = offTagsToCategory(p.categories_tags);
        // Parse the quantity string returned by OFF (e.g. "500 g" or "1 kg").
        // If no quantity is provided, default to 1 piece.  OFF's quantity
        // field may include decimals, commas or units; this parser extracts
        // the numeric part and unit.
        let quantityNum = 1;
        let unit = "piece";
        if (typeof p.quantity === "string" && p.quantity.trim() !== "") {
          // Replace commas with dots for decimal parsing and split into parts
          const qty = p.quantity.replace(/,/g, ".").trim();
          const match = qty.match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z]+)?/);
          if (match) {
            quantityNum = parseFloat(match[1]);
            if (!isNaN(quantityNum) && match[2]) {
              unit = match[2].toLowerCase();
            }
          }
        }

        candidate = {
          name,
          category,
          quantity: quantityNum,
          unit,
          brand: p.brands || undefined,
          upc: barcode,
          imageUrl: p.image_url || undefined,
        };
      }

      cache.set(barcode, { data: candidate, expiry: now + TTL_MS });
      res.json(candidate);
    } catch (error) {
      // A definite failure (an error status, a body that is not JSON) is remembered as "not found" for five minutes. A TIMEOUT is not:
      // it says nothing about the barcode, only that the upstream was slow just now, so the next scan asks again (Codex, #1590).
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      if (!timedOut) cache.set(barcode, { data: null, expiry: now + 5 * 60 * 1000 });
      res.json(null);
    }
  });

  return router;
}

export default createLookupRouter();
