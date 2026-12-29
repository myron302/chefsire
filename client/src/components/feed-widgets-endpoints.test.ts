import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The feed's Daily Quests and AI Suggestions widgets once called /api/quests/daily/<userId> and
// /api/suggestions/today/<userId>, which don't exist (the server reads the user from the session), so both widgets
// always failed with 404. They also shared a React Query key with their full pages, which cache a different shape.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("feed widgets call the session-scoped endpoints the server actually serves", () => {
  const quests = read("./DailyQuests.tsx");
  const suggestions = read("./AISuggestions.tsx");
  assert.ok(quests.includes('>("/api/quests/daily")'), "DailyQuests fetches /api/quests/daily");
  assert.ok(suggestions.includes('>("/api/suggestions/today")'), "AISuggestions fetches /api/suggestions/today");
  assert.doesNotMatch(quests + suggestions, /\/api\/(quests\/daily|suggestions\/today)\/\$\{/);

  assert.match(read("../../../server/routes/quests.ts"), /router\.get\("\/daily", requireAuth/);
  assert.match(read("../../../server/routes/suggestions.ts"), /router\.get\("\/today", requireAuth/);
});

test("widgets and full pages never share a cache entry of a different shape", () => {
  assert.match(read("./DailyQuests.tsx"), /queryKey: \["\/api\/quests\/daily", user\?\.id, "feed-widget"\]/);
  assert.match(read("./AISuggestions.tsx"), /queryKey: \["\/api\/suggestions\/today", user\?\.id, "feed-widget"\]/);
  assert.match(read("../pages/QuestsPage.tsx"), /queryKey: \["\/api\/quests\/daily", user\?\.id\]/);
  assert.match(read("../pages/SuggestionsPage.tsx"), /queryKey: \["\/api\/suggestions\/today", user\?\.id\]/);
});


test("mounted suggestions remain usable when a dismiss or privacy refetch shrinks the active list", async () => {
  const { build } = await import("esbuild");
  const { default: React } = await import("react");
  const { create, act } = await import("react-test-renderer");
  const { mkdirSync, mkdtempSync, rmSync } = await import("node:fs");
  const { dirname, join, resolve } = await import("node:path");
  const { fileURLToPath, pathToFileURL } = await import("node:url");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const cache = join(root, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, "feed-suggestions-"));
  const key = "__chefsireSuggestionWidgetFixture";
  const oldFixture = Object.getOwnPropertyDescriptor(globalThis, key);
  const item = (id: string, dismissed = false) => ({ id, title: "Suggestion " + id, suggestionType: "trending", dismissed });
  const fixture = { data: [item("A"), item("B"), item("C"), item("D")], dismissed: [] as string[] };
  Object.defineProperty(globalThis, key, { configurable: true, value: fixture });
  let view: import("react-test-renderer").ReactTestRenderer | undefined;
  try {
    await build({
      stdin: { contents: 'export { default } from "./client/src/components/AISuggestions.tsx";', resolveDir: root, loader: "ts" },
      absWorkingDir: root, outfile: join(dir, "widget.mjs"), bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
      plugins: [{ name: "suggestion-widget-fixtures", setup(b) {
        b.onResolve({ filter: /contexts\/UserContext$|components\/ui\/|^@tanstack\/react-query$|^wouter$/ }, ({ path }) => ({ path, namespace: "suggestion-fixture" }));
        b.onLoad({ filter: /.*/, namespace: "suggestion-fixture" }, ({ path }) => ({
          contents: path.endsWith("UserContext") ? 'export const useUser=()=>({user:{id:"fixture"},loading:false});' :
            path === "@tanstack/react-query" ? `const fixture=()=>globalThis.${key}; export const useQuery=()=>({data:{suggestions:fixture().data},isLoading:false,error:null}); export const useMutation=()=>({mutate:id=>fixture().dismissed.push(id)}); export const useQueryClient=()=>({invalidateQueries(){}});` :
            path === "wouter" ? "import React from 'react'; export const Link=({children,...p})=>React.createElement('a',p,children);" :
            "import React from 'react'; const tag=(name)=>({children,...p})=>React.createElement(name,p,children); export const Card=tag('section'), CardContent=tag('div'), Button=tag('button'), Badge=tag('span');",
          loader: "js", resolveDir: root
        }));
      }}],
    });
    const { default: Widget } = await import(pathToFileURL(join(dir, "widget.mjs")).href);
    const element = () => React.createElement(Widget);
    await act(async () => { view = create(element()); });
    const dot = (i: number) => view!.root.findAllByType("button").find(b => b.props["aria-label"] === "Go to suggestion " + i)!;
    const check = (id: string, counter?: string) => {
      assert.ok(view!.root.findAllByType("h3").some(h => h.children.includes("Suggestion " + id)));
      if (counter) {
        assert.ok(view!.root.findAllByType("span").some(s => s.children.join("") === counter), "accurate page count " + counter);
        assert.match(dot(Number(counter.split("/")[0])).props.className, /w-6 bg-primary/, "the selected dot agrees");
      }
    };
    const update = async (data: typeof fixture.data) => { fixture.data = data; await act(async () => view!.update(element())); };
    const arrows = () => view!.root.findAllByType("button").filter(b => b.props.variant === "outline");
    check("A", "1 / 4");
    await act(async () => dot(4).props.onClick());
    check("D", "4 / 4");
    const dismiss = view!.root.findAllByType("button").find(b => b.props.variant === "ghost")!;
    await act(async () => dismiss.props.onClick({ preventDefault() {}, stopPropagation() {} }));
    assert.deepEqual(fixture.dismissed, ["D"]);
    // Simulate the new server answer once the successful dismiss invalidates the query;
    // another suggestion also became invisible. There is still a nonempty active list.
    await update([item("A"), item("B"), item("D", true)]);
    check("B", "2 / 2");
    await act(async () => arrows()[1].props.onClick());
    check("A", "1 / 2");
    await act(async () => arrows()[0].props.onClick());
    check("B", "2 / 2");
    await update([item("A")]);
    check("A");
    await update([]);
    assert.equal(view!.toJSON(), null);
    await update([item("E"), item("F")]);
    assert.ok(view!.root.findAllByType("h3").some(h => h.children.includes("Suggestion E") || h.children.includes("Suggestion F")));
    await act(async () => dot(1).props.onClick());
    check("E", "1 / 2");
  } finally {
    if (view) await act(async () => view!.unmount());
    if (oldFixture) Object.defineProperty(globalThis, key, oldFixture);
    else Reflect.deleteProperty(globalThis, key);
    rmSync(dir, { recursive: true, force: true });
  }
});
