/**
 * A wedding vendor's application, as the page at /services/vendor-listing sends it.
 *
 * Why this exists (2026-12-27, `…KhTAdu`). The page posted its form as it stood: `agreeToTerms` where the route requires `agree`,
 * an empty string for each optional field left blank (each refused by a minimum length or by `.url()`), prices as strings, and
 * "Years in Business" as a range ("1-3"). So every application from the page was refused with a 400, and the page, which treated any
 * failure as "the API is not wired yet", showed "You're on the list!". Nothing was stored. Separately, the route never read the
 * session (no `optionalAuth`), so even an accepted listing from a signed-in vendor was stored with no owner. The create-answer canary
 * found that one; the 400 was found reading the page while writing its case.
 *
 * V1 the page's body for a form with only the required fields filled is accepted: as a signed-in member the listing is theirs and
 *    pending; signed out it is accepted with no owner, as before. The body the page used to send is refused (the control: the rule
 *    really is applied, so V1's 200 means the new body meets it).
 * V2 the page's body for a form with every field filled stores each field: numbers as numbers, the years range as its lower bound.
 * V4 each plan the page offers (basic, featured, premium) is accepted and stored as chosen.
 * V3 the page's own check (`vendorListingProblems`) and the route agree: every body it passes is stored, and every body it refuses is
 *    refused with nothing stored.
 *
 * Real HTTP, the real app, real SQL, on the production-shaped database (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { storedPendingListing, vendorListingProblems, vendorListingRequestBody, type VendorListingForm } from "../../shared/wedding-vendor-listing";

const PG_URL = process.env.CS_TEST_PG_URL;

/** The page's form state when it starts (DEFAULT_FORM in vendor-listing.tsx). */
const BLANK: VendorListingForm = {
  businessName: "", contactName: "", email: "", phone: "", website: "", instagramHandle: "", category: "", city: "", state: "",
  description: "", minPrice: "", maxPrice: "", yearsInBusiness: "", agreeToTerms: false,
};

if (!PG_URL) {
  test("wedding vendor listing submit (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "vendorsubmit");
  const local = new pg.Pool({ ...scratch.config, max: 6 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@vendorsubmit.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { testAuthHeader } = await import("../test-support/auth-test-env");
  const { default: app } = await import("../app");

  const tag = randomUUID().slice(0, 8);
  let server: Server;
  let member = "";
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (body: unknown, as?: string) => {
    const res = await fetch(base() + "/api/wedding/vendor-listings", {
      method: "POST", headers: { "content-type": "application/json", ...(as ? testAuthHeader(as) : {}) }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text };
  };
  const stored = async (name: string) =>
    (await local.query(`SELECT * FROM wedding_vendor_listings WHERE business_name = $1`, [name])).rows;
  const required = (name: string): VendorListingForm => ({ ...BLANK, businessName: name, email: "hello@blooms.example", category: "florist", city: "Hartford", state: "CT", agreeToTerms: true });

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    member = `vendor-${tag}`;
    await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@example.test', 'Vendor')`, [member]);
  });
  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("V1: the page's body for the required fields is accepted, owned when signed in; the old body is refused", async () => {
    const signedIn = `Signed-in Blooms ${tag}`;
    const body = vendorListingRequestBody(required(signedIn), "featured");
    assert.deepEqual(vendorListingProblems(body), [], "the page's own check passes it");
    const r = await post(body, member);
    assert.equal(r.status, 200, r.text);
    const [row] = await stored(signedIn);
    assert.equal(row?.user_id, member, "a signed-in vendor's listing is theirs");
    assert.equal(row?.status, "pending");
    assert.equal(row?.plan, "featured");
    assert.equal(row?.agree, true);
    assert.equal(String(r.json?.listing?.id), String(row?.id), "the answer names the stored listing");
    // The page shows success only for this check; the route's real answer must pass it, or a stored application reads as unconfirmed.
    assert.deepEqual(storedPendingListing(r.json), { id: r.json.listing.id });

    const anonymous = `Signed-out Blooms ${tag}`;
    const a = await post(vendorListingRequestBody(required(anonymous), "basic"));
    assert.equal(a.status, 200, a.text);
    const [arow] = await stored(anonymous);
    assert.ok(arow, "a signed-out application is still accepted");
    assert.equal(arow.user_id, null, "and has no owner");

    // What the page sent before: the form as it stood. Refused, and nothing stored.
    const before = `Old body Blooms ${tag}`;
    const old = await post({ ...required(before), plan: "featured" }, member);
    assert.equal(old.status, 400, `the old body must still be refused, or V1 proves nothing about the new one: ${old.text}`);
    assert.equal((await stored(before)).length, 0);
  });

  test("V2: every field the page collects is stored, numbers as numbers and the years range as its lower bound", async () => {
    const name = `Full Blooms ${tag}`;
    const form: VendorListingForm = {
      ...required(name), contactName: "  Rosa Petal ", phone: "(860) 555-0199", website: "https://blooms.example/weddings",
      instagramHandle: "@bloomsct", description: "Seasonal wedding florals for Hartford County.", minPrice: "1500", maxPrice: "8000",
      yearsInBusiness: "3-5",
    };
    const body = vendorListingRequestBody(form, "premium");
    assert.deepEqual(vendorListingProblems(body), []);
    const r = await post(body, member);
    assert.equal(r.status, 200, r.text);
    const [row] = await stored(name);
    // Production's older table holds years_in_business as VARCHAR (test-support/production-shaped-database.ts), so it comes back "3".
    assert.deepEqual(
      [row.contact_name, row.email, row.phone, row.website, row.instagram_handle, row.category, row.city, row.state, row.description, row.min_price, row.max_price, Number(row.years_in_business), row.plan, row.user_id],
      ["Rosa Petal", "hello@blooms.example", "(860) 555-0199", "https://blooms.example/weddings", "@bloomsct", "florist", "Hartford", "CT",
        "Seasonal wedding florals for Hartford County.", 1500, 8000, 3, "premium", member],
    );
  });

  test("V4: each plan the page offers is accepted and stored as chosen", async () => {
    // The page's plan ids (PLANS in vendor-listing.tsx). The route used to take "pro" for the top plan, which nothing offered.
    for (const plan of ["basic", "featured", "premium"] as const) {
      const name = `Plan ${plan} ${tag}`;
      const r = await post(vendorListingRequestBody(required(name), plan), member);
      assert.equal(r.status, 200, `${plan}: ${r.text}`);
      assert.equal((await stored(name))[0]?.plan, plan);
    }
  });

  test("V3: the page's own check and the route agree, field by field", async () => {
    const cases: Array<[string, Partial<VendorListingForm>, boolean]> = [
      ["blank optional fields", {}, true],
      ["one-letter contact name", { contactName: "R" }, false],
      ["short phone", { phone: "555" }, false],
      ["script website", { website: "javascript:alert(1)" }, false],
      ["scheme-less website", { website: "blooms.example" }, false],
      ["short description", { description: "Flowers" }, false],
      ["fractional price", { minPrice: "15.50" }, false],
      ["negative price", { maxPrice: "-1" }, false],
      ["one-letter state", { state: "C" }, false],
      ["no category", { category: "" }, false],
      ["terms not ticked", { agreeToTerms: false }, false],
      ["years 10+", { yearsInBusiness: "10+" }, true],
    ];
    const wrong: string[] = [];
    for (const [i, [what, change, accepted]] of cases.entries()) {
      const name = `Case ${i} ${tag}`;
      const body = vendorListingRequestBody({ ...required(name), ...change }, "basic");
      const problems = vendorListingProblems(body);
      const r = await post(body, member);
      const rows = (await stored(name)).length;
      const pageSays = problems.length === 0;
      const routeSays = r.status === 200 && rows === 1;
      if (pageSays !== accepted || routeSays !== accepted || (!accepted && rows !== 0)) {
        wrong.push(`${what}: expected ${accepted ? "accepted" : "refused"}; page problems ${JSON.stringify(problems)}, route ${r.status}, rows ${rows}`);
      }
    }
    assert.deepEqual(wrong, []);
  });
}
