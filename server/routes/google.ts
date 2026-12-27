// server/routes/google.ts
import { Router } from "express";
import fetch from "node-fetch";
import { outboundSignal, pipeUpstreamBody } from "../lib/outbound-timeout";
import { parseCoordinates } from "../services/catering-geo";
import { googleImageLimiter, googleSearchLimiter } from "../middleware/rate-limit";

export const googleRouter = Router();

const GOOGLE_KEY = process.env.GOOGLE_MAPS_API_KEY ?? "";
const UA = "ChefSire-BiteMap/1.0 (+https://chefsire.com)";

function sendJson(res: any, code: number, body: any) {
  res.status(code).json(body);
}

// -------------------------
// DIAGNOSTICS
// -------------------------
/*
 * The key the BROWSER gets, for the Maps JavaScript API. Read per request, like the diagnostics below.
 *
 * Until 2026-12-27 `/maps-script` handed every visitor GOOGLE_MAPS_API_KEY itself, which is also the key this file's server-side calls
 * use (Places search and details, geocoding, photos, static maps). Server-side calls send no browser referrer, so that key cannot be
 * restricted to chefsire.com pages, and anyone who fetched `/maps-script` could run billed Places and Geocoding requests on it.
 *
 * GOOGLE_MAPS_BROWSER_KEY is a second key meant to be restricted in Google Cloud to chefsire.com referrers. Its API list needs the Maps
 * JavaScript API, Places API and Geocoding API, because pages call PlacesService, Autocomplete and Geocoder from the browser with it.
 *
 * `/maps-script` serves the browser key and nothing else. It FAILS CLOSED (GPT's decision, #1536, 2026-12-27 07:38 UTC): with no browser
 * key, a blank one, or one equal to the server key, it answers a generic 503 that names no key, length or setting, and the maps say they
 * are unavailable. The server key is never a fallback. Making the browser key is Myron's step in Google Cloud and Plesk.
 */
function serverKey(): string {
  return process.env.GOOGLE_MAPS_API_KEY ?? "";
}
function browserKey(): string {
  return (process.env.GOOGLE_MAPS_BROWSER_KEY ?? "").trim();
}

// Public, and linked from BiteMap's search-failure notice: it says whether each key is set and nothing about either key itself. Until
// 2026-12-27 it also answered the server key's length.
googleRouter.get("/diagnostics", (_req, res) => {
  return sendJson(res, 200, {
    ok: true,
    hasKey: Boolean(serverKey()),
    hasBrowserKey: Boolean(browserKey()),
    note:
      "If hasKey=false, set GOOGLE_MAPS_API_KEY in Plesk → Node.js → Environment Variables, then Restart App.",
  });
});

// -------------------------
// MAPS SCRIPT
// -------------------------
export const MAPS_UNAVAILABLE = { error: "maps_unavailable", message: "The map is not available right now." } as const;

googleRouter.get("/maps-script", (_req, res) => {
  const key = browserKey();
  if (!key || key === serverKey().trim()) {
    res.set("Cache-Control", "no-store");
    return sendJson(res, 503, MAPS_UNAVAILABLE);
  }
  res.set("Content-Type", "text/plain");
  res.set("Cache-Control", "private, max-age=3600");
  return res.send(key);
});

// -------------------------
// GEOCODE HELPER
// -------------------------
export async function geocodeLocation(near: string) {
  // Refused before any request: without a key, Google answers REQUEST_DENIED after a round trip that told it what was searched for
  // (the same fix as /:placeId/details, #1584).
  if (!GOOGLE_KEY) throw new Error("geocode unavailable: GOOGLE_MAPS_API_KEY is not set");
  const u = new URL("https://maps.googleapis.com/maps/api/geocode/json");
  u.searchParams.set("address", near);
  u.searchParams.set("key", GOOGLE_KEY);

  const r = await fetch(u.toString(), { headers: { "User-Agent": UA }, signal: outboundSignal() });
  const j: any = await r.json();

  if (j.status !== "OK") throw new Error(`geocode failed: ${j.status}`);
  const c = j?.results?.[0]?.geometry?.location;
  if (!c) throw new Error("No results from geocoding");
  return { lat: c.lat, lng: c.lng };
}

/**
 * A member's service location as coordinates: "lat,lng" is used as given, and only anything else is sent to Google. Null when neither
 * works. Five catering/profile handlers used to geocode FIRST and then prefer the parsed coordinates, so a member who typed coordinates
 * still waited on (and was disclosed to) Google for an answer that was thrown away.
 */
export async function serviceLocationCoordinates(location: string, geocode: typeof geocodeLocation = geocodeLocation): Promise<{ latitude: number; longitude: number } | null> {
  const parsed = parseCoordinates(location);
  if (parsed) return parsed;
  const geocoded = await geocode(location).catch(() => null);
  return geocoded && { latitude: geocoded.lat, longitude: geocoded.lng };
}

// -------------------------
// SEARCH (Text or Nearby)
// -------------------------
googleRouter.get("/search", googleSearchLimiter, async (req, res) => {
  try {
    if (!GOOGLE_KEY) {
      return sendJson(res, 500, { error: "missing_key", message: "GOOGLE_MAPS_API_KEY not visible" });
    }

    const q =
      (req.query.q as string) ||
      (req.query.query as string) ||
      (req.query.keyword as string) ||
      "restaurant";

    const ll = (req.query.ll as string) || "";
    const nearParam = (req.query.near as string) || (req.query.location as string) || "";
    const limit = Math.min(60, Number(req.query.limit) || 20);

    let lat: number | undefined;
    let lng: number | undefined;
    let near = nearParam.trim();

    // ✅ Handle location priority: ll > near > New York
    if (ll) {
      const [la, ln] = ll.split(",").map(Number);
      if (Number.isFinite(la) && Number.isFinite(ln)) {
        lat = la;
        lng = ln;
      }
    } else if (near) {
      const c = await geocodeLocation(near);
      lat = c.lat;
      lng = c.lng;
    } else {
      // Default fallback to New York
      const c = await geocodeLocation("New York, NY");
      lat = c.lat;
      lng = c.lng;
      near = "New York, NY";
    }

    const u = new URL("https://maps.googleapis.com/maps/api/place/nearbysearch/json");
    u.searchParams.set("key", GOOGLE_KEY);
    u.searchParams.set("keyword", q);
    u.searchParams.set("type", "restaurant");
    u.searchParams.set("radius", "4000");
    u.searchParams.set("location", `${lat},${lng}`);

    const r = await fetch(u.toString(), { headers: { "User-Agent": UA }, signal: outboundSignal() });
    const j: any = await r.json();

    if (j.status !== "OK" && j.status !== "ZERO_RESULTS") {
      return sendJson(res, 502, { error: "google_api_error", status: j.status, message: j.error_message });
    }

    const results = Array.isArray(j.results)
      ? j.results.slice(0, limit).map((p: any) => ({
          ...p,
          __photoRef: p.photos?.[0]?.photo_reference || null,
        }))
      : [];

    return sendJson(res, 200, { status: j.status, near, results });
  } catch (err: any) {
    console.error("google/search error", err);
    return sendJson(res, 500, { error: "google_search_failed", message: "Place search failed" });
  }
});

// -------------------------
// PLACE DETAILS
// -------------------------
googleRouter.get("/:placeId/details", googleSearchLimiter, async (req, res) => {
  try {
    // Same refusal as /search and /maps-script. Without it, an unset key sent the request to Google with `key=`, so the answer depended
    // on whether Google was reachable (500 offline, 502 REQUEST_DENIED online) -- found by the parameterised sweep (#1584).
    if (!GOOGLE_KEY) {
      return sendJson(res, 500, { error: "missing_key", message: "GOOGLE_MAPS_API_KEY not visible" });
    }
    const placeId = req.params.placeId;
    const reviewsLimit = Math.min(10, Number(req.query.reviewsLimit) || 5);

    const u = new URL("https://maps.googleapis.com/maps/api/place/details/json");
    u.searchParams.set("key", GOOGLE_KEY);
    u.searchParams.set("place_id", placeId);
    u.searchParams.set(
      "fields",
      "place_id,name,formatted_address,geometry,rating,user_ratings_total,price_level,website,url,formatted_phone_number,reviews,types"
    );

    const r = await fetch(u.toString(), { headers: { "User-Agent": UA }, signal: outboundSignal() });
    const j: any = await r.json();
    if (j.status !== "OK") {
      return sendJson(res, 502, { error: "google_api_error", status: j.status, message: j.error_message });
    }

    const result = j.result || {};
    const reviews = (result.reviews || []).slice(0, reviewsLimit).map((r: any, i: number) => ({
      id: r.time ? String(r.time) : `review-${i}`,
      author: r.author_name || "Anonymous",
      text: r.text || "",
      rating: r.rating || null,
      created_at: r.time ? new Date(r.time * 1000).toISOString() : null,
    }));

    return sendJson(res, 200, {
      id: placeId,
      name: result.name,
      website: result.website || null,
      url: result.url || null,
      tel: result.formatted_phone_number || null,
      location: {
        address: result.formatted_address || null,
        lat: result.geometry?.location?.lat || null,
        lng: result.geometry?.location?.lng || null,
      },
      rating: result.rating || null,
      user_ratings_total: result.user_ratings_total || null,
      price: result.price_level || null,
      categories: result.types || [],
      reviews,
    });
  } catch (err: any) {
    console.error("google/details error", err);
    return sendJson(res, 500, { error: "google_details_failed", message: "Place details failed" });
  }
});

// -------------------------
// PHOTO & STATIC MAP
// -------------------------
// Without a key these used to call Google anyway, with `key=` (the same gap /search and /details closed in #1584). Now they refuse
// before any request, like those two.
googleRouter.get("/photo", googleImageLimiter, async (req, res) => {
  try {
    if (!GOOGLE_KEY) return res.status(503).send("unavailable");
    const ref = (req.query.ref as string) || "";
    if (!ref) return res.status(400).send("Missing photo reference");

    const u = new URL("https://maps.googleapis.com/maps/api/place/photo");
    u.searchParams.set("key", GOOGLE_KEY);
    u.searchParams.set("photo_reference", ref);
    u.searchParams.set("maxwidth", "800");

    const r = await fetch(u.toString(), { redirect: "follow" as any, signal: outboundSignal() });
    if (!r.ok) return res.status(404).send("no_photo");

    res.set("Content-Type", r.headers.get("content-type") || "image/jpeg");
    res.set("Cache-Control", "public, max-age=86400");
    return pipeUpstreamBody(r.body, res);
  } catch {
    return res.status(404).send("no_photo");
  }
});

googleRouter.get("/staticmap", googleImageLimiter, async (req, res) => {
  try {
    if (!GOOGLE_KEY) return res.status(503).send("unavailable");
    const center = (req.query.center as string) || "";
    const markers = (req.query.markers as string) || "";
    const zoom = String(Math.max(3, Math.min(19, Number(req.query.zoom) || 13)));
    const size = (req.query.size as string) || "640x360";

    const u = new URL("https://maps.googleapis.com/maps/api/staticmap");
    u.searchParams.set("key", GOOGLE_KEY);
    u.searchParams.set("size", size);
    u.searchParams.set("zoom", zoom);
    if (center) u.searchParams.set("center", center);
    if (markers) u.searchParams.append("markers", markers);

    const r = await fetch(u.toString(), { signal: outboundSignal() });
    if (!r.ok) return res.status(404).send("no_map");

    res.set("Content-Type", r.headers.get("content-type") || "image/png");
    res.set("Cache-Control", "public, max-age=86400");
    return pipeUpstreamBody(r.body, res);
  } catch {
    return res.status(404).send("no_map");
  }
});
