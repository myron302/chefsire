/**
 * The feed's Trending box is cached per member.
 *
 * Since 2026-12-25 (#1921), `GET /api/recipes/trending` answers per viewer: an approved follower sees a private account's recipe posts,
 * a private club's member sees its recipes. The client's query cache never goes stale by itself (`staleTime: Infinity` in
 * lib/queryClient.ts) and sign-out does not clear it, so a key without the member would hand one member's answer to the next member
 * who signs in on the same tab. The feed's own post list is keyed the same way, by `currentUserId`.
 *
 * A source guard: it reads feed.tsx and fails if the trending query's key does not carry `currentUserId`, or if any other
 * useQuery in the client caches /api/recipes/trending under a key without the member.
 */
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLIENT_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await sources(full)));
    else if (/\.(tsx?|jsx?)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(full);
  }
  return out;
}

/** Every `queryKey: [...]` whose first element is the trending path, with the file it is in. */
async function trendingKeys() {
  const found: Array<{ file: string; key: string }> = [];
  for (const file of await sources(CLIENT_SRC)) {
    const text = await readFile(file, "utf8");
    for (const m of text.matchAll(/queryKey:\s*(\[\s*["'`]\/api\/recipes\/trending["'`][^\]]*\])/g)) {
      found.push({ file: path.relative(CLIENT_SRC, file), key: m[1] });
    }
  }
  return found;
}

test("the feed's trending query is keyed by the signed-in member", async () => {
  const keys = await trendingKeys();
  assert.ok(keys.some((k) => k.file === path.join("pages", "social", "feed.tsx")), `the feed still has a trending query: ${JSON.stringify(keys)}`);
  for (const { file, key } of keys) {
    assert.match(key, /currentUserId/, `${file} caches /api/recipes/trending without the member: ${key}`);
  }
});

test("the guard recognises the shape it was written for", () => {
  const sample = `useQuery({ queryKey: ["/api/recipes/trending"], queryFn })`;
  const m = [...sample.matchAll(/queryKey:\s*(\[\s*["'`]\/api\/recipes\/trending["'`][^\]]*\])/g)];
  assert.equal(m.length, 1);
  assert.doesNotMatch(m[0][1], /currentUserId/);
});
