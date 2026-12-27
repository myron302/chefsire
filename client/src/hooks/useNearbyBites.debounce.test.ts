import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

/*
 * BiteMap's search box changes `q` on every keystroke, and each search is a billed Google search plus a geocode on the server key. Until
 * 2026-12-27 every keystroke sent one. The hook now waits for a pause:
 *   S1 typing "sushi" one letter at a time, faster than the pause, sends ONE search, for "sushi";
 *   S2 the first load still searches, once, and shows loading at once rather than an empty list;
 *   S3 refetch() searches immediately, without waiting;
 *   S4 a pause between two words sends one search for each;
 *   S5 pressing Search (refetch) while a typed search is still waiting sends ONE search, not that one and then the timer's
 *      (Codex and Greptile on #1995: the timer also aborted the search the member asked for).
 */
async function withHook(run: (ctx: { requests: string[]; setQ: (q: string) => Promise<void>; latest: () => any }) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://chefsire.test/bitemap" });
  const requests: string[] = [];
  const globals: Record<string, unknown> = {
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (url: string) => {
      requests.push(new URL(String(url), "https://chefsire.test").searchParams.get("q") ?? "");
      return Response.json({ status: "OK", results: [] });
    },
  };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const { useNearbyBites } = await import("./useNearbyBites");
  const root = createRoot(dom.window.document.querySelector("#root")!);
  let latest: any = null;
  let setOuter: (q: string) => void = () => {};
  function Probe() {
    const [q, setQ] = React.useState("restaurant");
    setOuter = setQ;
    latest = useNearbyBites({ q, near: "Hartford, CT", limit: 20 });
    return null;
  }
  try {
    await act(async () => root.render(React.createElement(Probe)));
    await run({ requests, setQ: async (q) => act(async () => setOuter(q)), latest: () => latest });
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as any)[key];
    }
    dom.window.close();
  }
}
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

test("S1 and S2: the first load searches once, and typing a word sends one search for the whole word", async () => {
  const { NEARBY_SEARCH_DEBOUNCE_MS } = await import("./useNearbyBites");
  await withHook(async ({ requests, setQ, latest }) => {
    assert.equal(latest().isLoading, true, "the first load must show as loading at once, not as an empty list");
    await wait(NEARBY_SEARCH_DEBOUNCE_MS + 150);
    assert.deepEqual(requests, ["restaurant"]);
    for (const q of ["s", "su", "sus", "sush", "sushi"]) { await setQ(q); await wait(40); }
    assert.deepEqual(requests, ["restaurant"], "a search went out mid-word");
    await wait(NEARBY_SEARCH_DEBOUNCE_MS + 150);
    assert.deepEqual(requests, ["restaurant", "sushi"]);
  });
});

test("S3 refetch searches at once", async () => {
  const { NEARBY_SEARCH_DEBOUNCE_MS } = await import("./useNearbyBites");
  await withHook(async ({ requests, latest }) => {
    await wait(NEARBY_SEARCH_DEBOUNCE_MS + 150);
    await act(async () => { await latest().refetch(); });
    assert.deepEqual(requests, ["restaurant", "restaurant"]);
  });
});

test("S4 a pause between two words sends one search for each", async () => {
  const { NEARBY_SEARCH_DEBOUNCE_MS } = await import("./useNearbyBites");
  await withHook(async ({ requests, setQ }) => {
    await wait(NEARBY_SEARCH_DEBOUNCE_MS + 150);
    await setQ("pizza"); await wait(NEARBY_SEARCH_DEBOUNCE_MS + 150);
    await setQ("tacos"); await wait(NEARBY_SEARCH_DEBOUNCE_MS + 150);
    assert.deepEqual(requests, ["restaurant", "pizza", "tacos"]);
  });
});

test("S5 Search pressed before the pause ends sends one search, and the timer does not send it again", async () => {
  const { NEARBY_SEARCH_DEBOUNCE_MS } = await import("./useNearbyBites");
  await withHook(async ({ requests, setQ, latest }) => {
    await wait(NEARBY_SEARCH_DEBOUNCE_MS + 150);
    await setQ("ramen");
    await wait(50);
    await act(async () => { await latest().refetch(); });
    await wait(NEARBY_SEARCH_DEBOUNCE_MS + 150);
    assert.deepEqual(requests, ["restaurant", "ramen"]);
    assert.equal(latest().error, null);
    assert.equal(latest().isLoading, false, "the requested search was aborted by the timer");
  });
});
