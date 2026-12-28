/**
 * A member's catering/service location: coordinates typed as "lat,lng" are used as given and never sent to Google, and with no Google key
 * nothing is sent at all.
 *
 * Five handlers (catering enable, settings, profile; users catering enable and settings) used to geocode first and prefer the parsed
 * coordinates afterwards, so a member who typed coordinates still waited on Google -- and told it the location -- for an answer that was
 * thrown away. And with no key, geocodeLocation still made the request with `key=` (the same defect #1584 fixed for place details).
 */
// No key, before google.ts reads it at import.
delete process.env.GOOGLE_MAPS_API_KEY;
import test from "node:test";
import assert from "node:assert/strict";

const { geocodeLocation, serviceLocationCoordinates } = await import("./google");

test("L1 coordinates are used as given: the geocoder is never asked", async () => {
  const asked: string[] = [];
  const spy = async (near: string) => { asked.push(near); return { lat: 0, lng: 0 }; };
  assert.deepEqual(await serviceLocationCoordinates("41.7637,-72.6851", spy), { latitude: 41.7637, longitude: -72.6851 });
  assert.deepEqual(await serviceLocationCoordinates("-33.8688,151.2093", spy), { latitude: -33.8688, longitude: 151.2093 });
  assert.deepEqual(asked, []);
});

test("L2 anything else goes to the geocoder once, and a geocoder failure is null, not a throw", async () => {
  const asked: string[] = [];
  const found = async (near: string) => { asked.push(near); return { lat: 41.76, lng: -72.68 }; };
  assert.deepEqual(await serviceLocationCoordinates("Hartford, CT", found), { latitude: 41.76, longitude: -72.68 });
  assert.deepEqual(asked, ["Hartford, CT"]);
  // Out of range is not coordinates: it is geocoded like any other text.
  assert.deepEqual(await serviceLocationCoordinates("91,10", found), { latitude: 41.76, longitude: -72.68 });
  assert.equal(await serviceLocationCoordinates("Nowhere", async () => { throw new Error("ZERO_RESULTS"); }), null);
});

test("L3 with no Google key, geocodeLocation refuses before making any request", async () => {
  await assert.rejects(geocodeLocation("Hartford, CT"), /GOOGLE_MAPS_API_KEY is not set/);
  // And the default path through the helper answers null rather than reaching Google.
  assert.equal(await serviceLocationCoordinates("Hartford, CT"), null);
});
