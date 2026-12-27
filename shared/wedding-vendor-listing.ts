/**
 * A wedding vendor's listing application: the one rule the server holds (`POST /api/wedding/vendor-listings`), and the one way the
 * page at /services/vendor-listing turns its form into a request that rule accepts.
 *
 * Why this is shared (2026-12-27). The page sent its form as it stood: `agreeToTerms` where the server requires `agree`, an empty
 * string for every optional field it left blank (each refused by a minimum length or by `.url()`), its prices as strings, and
 * "Years in Business" as a range such as "1-3" where the server takes a whole number. So every application from the page was refused
 * with a 400 (and choosing the Premium plan would have been refused even with the rest right: the route's enum said "pro"), and the
 * page, which treated any failure as "the API is not wired yet", told the vendor "You're on the list!". Nothing
 * was stored. With the schema and the body builder in one place, the page checks what it will send against the rule that judges it.
 */
import { z } from "zod";
import { externalHttpLink } from "./external-link";

// The page's three plans, and production's original word for the top one (its older table checked plan IN ('basic', 'featured',
// 'premium')). The route said "pro", which nothing offered, so choosing Premium on the page was refused too (2026-12-27).
export const VENDOR_LISTING_PLANS = ["basic", "featured", "premium"] as const;
export type VendorListingPlan = (typeof VENDOR_LISTING_PLANS)[number];

export const VendorListingSchema = z.object({
  businessName: z.string().min(2).max(120),
  contactName: z.string().min(2).max(120).optional(),
  email: z.string().email().optional(),
  phone: z.string().min(7).max(25).optional(),
  // `.url()` alone accepts `javascript:` and `data:`; the directory renders this as a link on ChefSire's origin.
  website: z.string().url().refine((value) => externalHttpLink(value) !== null, "Website must be an http(s) link").optional(),
  instagramHandle: z.string().min(2).max(60).optional(),

  category: z.string().min(2).max(60),
  city: z.string().min(2).max(60),
  state: z.string().min(2).max(60),

  description: z.string().min(10).max(2000).optional(),
  minPrice: z.number().int().min(0).max(10_000_000).optional(),
  maxPrice: z.number().int().min(0).max(10_000_000).optional(),
  yearsInBusiness: z.number().int().min(0).max(100).optional(),

  plan: z.enum(VENDOR_LISTING_PLANS).default("basic"),
  agree: z.boolean(),
});
export type VendorListingRequest = z.input<typeof VendorListingSchema>;

/** The page's form, every field as its inputs hold it. */
export type VendorListingForm = {
  businessName: string; contactName: string; email: string; phone: string; website: string; instagramHandle: string;
  category: string; city: string; state: string; description: string; minPrice: string; maxPrice: string; yearsInBusiness: string;
  agreeToTerms: boolean;
};

/**
 * "Years in Business" is chosen as a range; the listing stores a whole number, so each range is stored as its lower bound ("at least").
 * A value not listed here is left out rather than guessed.
 */
export const YEARS_IN_BUSINESS_RANGES: Readonly<Record<string, number>> = { "<1": 0, "1-3": 1, "3-5": 3, "5-10": 5, "10+": 10 };

const PRICE = /^\d+$/;

/** The request body for the form: trimmed, blanks left out, numbers as numbers, and the terms box as `agree`. */
export function vendorListingRequestBody(form: VendorListingForm, plan: VendorListingPlan): VendorListingRequest {
  const body: Record<string, unknown> = { plan, agree: form.agreeToTerms === true };
  for (const key of ["businessName", "contactName", "email", "phone", "website", "instagramHandle", "category", "city", "state", "description"] as const) {
    const value = typeof form[key] === "string" ? form[key].trim() : "";
    if (value) body[key] = value;
  }
  for (const key of ["minPrice", "maxPrice"] as const) {
    const value = typeof form[key] === "string" ? form[key].trim() : "";
    // A price that is not a whole number of dollars is sent as typed, so the check below names it instead of dropping it silently.
    if (value) body[key] = PRICE.test(value) ? Number(value) : value;
  }
  if (form.yearsInBusiness in YEARS_IN_BUSINESS_RANGES) body.yearsInBusiness = YEARS_IN_BUSINESS_RANGES[form.yearsInBusiness];
  return body as VendorListingRequest;
}

const FIELD_NAMES: Record<string, string> = {
  businessName: "Business name (at least 2 characters)", contactName: "Contact name (at least 2 characters, or leave it blank)",
  email: "Business email", phone: "Phone (7 to 25 characters, or leave it blank)", website: "Website (a full http:// or https:// link, or leave it blank)",
  instagramHandle: "Instagram (at least 2 characters, or leave it blank)", category: "Vendor category", city: "City (at least 2 characters)",
  state: "State (at least 2 characters)", description: "Description (at least 10 characters, or leave it blank)",
  minPrice: "Starting price (whole dollars)", maxPrice: "Top package price (whole dollars)", yearsInBusiness: "Years in business",
  plan: "Plan", agree: "Listing terms",
};

/** What the server would refuse in this body, as the page's own field names, in form order; empty when it would be accepted. */
export function vendorListingProblems(body: VendorListingRequest): string[] {
  const parsed = VendorListingSchema.safeParse(body);
  const problems = new Set<string>();
  if (!parsed.success) for (const issue of parsed.error.issues) problems.add(FIELD_NAMES[String(issue.path[0])] ?? String(issue.path[0]));
  if (body.agree !== true) problems.add(FIELD_NAMES.agree);
  const order = Object.values(FIELD_NAMES);
  return [...problems].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

/**
 * The listing the route says it stored, or null. The page shows its success screen only for this: an answer of `ok: true` with a
 * listing id and status `pending`. Anything else that came back as a 2xx (not JSON, `ok: false`, no id, another status) is
 * ambiguous, and the page says it could not confirm the application (GPT on #2003, 2026-12-27 13:39 UTC).
 */
export function storedPendingListing(answer: unknown): { id: number | string } | null {
  if (!answer || typeof answer !== "object") return null;
  const a = answer as { ok?: unknown; listing?: { id?: unknown; status?: unknown } | null };
  if (a.ok !== true || !a.listing || typeof a.listing !== "object") return null;
  const { id, status } = a.listing;
  const validId = (typeof id === "number" && Number.isSafeInteger(id) && id > 0) || (typeof id === "string" && /^[1-9]\d*$/.test(id));
  return validId && status === "pending" ? { id: id as number | string } : null;
}
