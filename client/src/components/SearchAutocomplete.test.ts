import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { build } from "esbuild";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

test("autocomplete binds suggestions and submit navigation to current input and source", async () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const cache = join(repo, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const temp = mkdtempSync(join(cache, "autocomplete-"));
  const destinations: string[] = [];
  const pending: Array<{ url: string; signal: AbortSignal; resolve: (response: Response) => void }> = [];
  const empty = { users: [], recipes: [], drinks: [], reviews: [], petFoods: [] };
  const results = (name: string) => ({ ...empty, query: name, drinks: [{ id: name, name, type: "drink", route: `/drinks/${name}`, matchKind: "recipe-exact" }] });
  const globals = {
    document: new EventTarget(),
    __autocompleteTest: { navigate: (path: string) => destinations.push(path) },
    fetch: (url: string, options: RequestInit) => new Promise<Response>(resolve => {
      pending.push({ url, signal: options.signal as AbortSignal, resolve });
    }),
  };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  let view: ReactTestRenderer | undefined;
  try {
    await build({
      entryPoints: [join(repo, "client/src/components/SearchAutocomplete.tsx")], outfile: join(temp, "search.mjs"),
      absWorkingDir: repo, bundle: true, packages: "external", platform: "node", format: "esm", jsx: "automatic",
      plugins: [{ name: "autocomplete-fixtures", setup(b) {
        b.onResolve({ filter: /^wouter$|components\/ui\/(input|avatar|use-toast)$|data\/pet-food\/canonical$/ }, ({ path }) => ({ path, namespace: "fixture" }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ loader: "js", resolveDir: repo, contents:
          path === "wouter" ? "export const useLocation=()=>['/',globalThis.__autocompleteTest.navigate];" :
          path.endsWith("use-toast") ? "export const useToast=()=>({toast(){}});" :
          path.endsWith("canonical") ? "export const resolveCanonicalPetFoodSlug=()=>null;" :
          path.endsWith("input") ? "import React from 'react';export const Input=React.forwardRef((p,ref)=>React.createElement('input',{...p,ref}));" :
          "import React from 'react';export const Avatar=p=>React.createElement('div',p);export const AvatarImage=p=>React.createElement('img',p);export const AvatarFallback=p=>React.createElement('div',p);",
        }));
      } }],
    });
    const { default: Search } = await import(pathToFileURL(join(temp, "search.mjs")).href);
    await act(async () => { view = create(React.createElement(Search)); });
    const input = () => view!.root.findByType("input");
    const type = async (value: string) => { await act(async () => input().props.onChange({ target: { value } })); };
    const debounce = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 330)); }); };
    const reply = async (index: number, name: string) => { await act(async () => pending[index].resolve(Response.json(results(name)))); };
    const submit = async () => { await act(async () => view!.root.findByType("form").props.onSubmit({ preventDefault() {} })); };
    const text = () => JSON.stringify(view!.toJSON());

    await type("coffee"); await debounce(); await reply(0, "coffee");
    assert.match(text(), /coffee/);
    await type("soup");
    await submit();
    assert.equal(destinations.at(-1), "/recipes?q=soup", "Enter during debounce must not navigate to the prior drink");
    await debounce();
    assert.equal(pending[0].signal.aborted, true);
    await type("salad"); await debounce();
    assert.equal(pending[1].signal.aborted, true);
    await reply(2, "salad"); await reply(1, "soup");
    assert.doesNotMatch(text(), /drinks\/soup/);
    await submit(); assert.equal(destinations.at(-1), "/drinks/salad");

    await act(async () => input().props.onFocus());
    await act(async () => view!.root.findAllByType("button").find(button => button.props.children === "External")!.props.onClick());
    await debounce();
    assert.match(pending[3].url, /source=external/);
    await type("");
    assert.equal(pending[3].signal.aborted, true);
    await reply(3, "obsolete-source");
    assert.doesNotMatch(text(), /obsolete-source|Searching\.\.\./);

    // A suggestion under a resting pointer is not a choice: hovering it, then pressing Enter, searches for what was typed. Measured on
    // `main` at b50f69e4 (2026-12-25): Enter opened the hovered chef's profile, because onMouseEnter set the keyboard selection and
    // nothing cleared it (found by `…KhTCM4` while writing #1904's test, which worked around it).
    const chef = { ...empty, query: "tea", users: [{ id: "u-teacher", type: "user", username: "teacher", displayName: "Teacher", avatar: "" }] };
    await type("tea"); await debounce();
    await act(async () => pending[4].resolve(Response.json(chef)));
    assert.match(text(), /Teacher/);
    const chefButton = () => view!.root.findAllByType("button").find((b) => b.findAll((n) => n.children.some((c) => typeof c === "string" && c.includes("Teacher"))).length > 0)!;
    const before = destinations.length;
    assert.ok(chefButton(), "the chef suggestion is not rendered as a button");
    // What a pointer resting over the suggestion fires (React's onMouseEnter, and onMouseMove/onPointerEnter if a handler uses them).
    for (const handler of ["onMouseEnter", "onMouseMove", "onPointerEnter", "onPointerMove", "onMouseOver"]) {
      await act(async () => chefButton().props[handler]?.({}));
    }
    await act(async () => input().props.onKeyDown({ key: "Enter", preventDefault() {} }));
    assert.equal(destinations.length, before + 1, "Enter did nothing");
    assert.equal(destinations.at(-1), "/recipes?q=tea", "Enter after a hover must search for the typed text, not open the hovered suggestion");
    // Every kind of suggestion: hovering it does not make it the keyboard's choice. The choice is visible as a standalone `bg-muted`
    // class (hover's own highlight is the CSS `hover:bg-muted`), so this checks each of the five render sites, including those whose
    // Enter destination would coincide with the typed search's.
    const every = {
      query: "mix",
      users: [{ id: "u-mix", type: "user", username: "mixer", displayName: "Mixer Chef", avatar: "", isChef: true }],
      recipes: [{ id: 7, type: "recipe", title: "Mix Salad", source: "chefsire" }],
      reviews: [{ id: "rv-mix", type: "review", name: "Mix Bistro", route: "/reviews?q=Mix%20Bistro" }],
      drinks: [{ id: "d-mix", type: "drink", name: "Mix Punch", route: "/drinks/mix-punch", matchKind: "category" }],
      petFoods: [{ id: "p-mix", type: "pet-food", name: "Mix Kibble", route: "/pet-food/mix-kibble", matchKind: "category" }],
    };
    await type("mix"); await debounce();
    await act(async () => pending.at(-1)!.resolve(Response.json(every)));
    const shown = ["Mixer Chef", "Mix Salad", "Mix Bistro", "Mix Punch", "Mix Kibble"];
    const suggestion = (label: string) => view!.root.findAllByType("button").find((b) => b.findAll((n) => n.children.some((c) => typeof c === "string" && c.includes(label))).length > 0);
    const chosen = () => view!.root.findAllByType("button").filter((b) => String(b.props.className ?? "").split(/\s+/).includes("bg-muted"));
    for (const label of shown) {
      const button = suggestion(label);
      assert.ok(button, `the ${label} suggestion is not rendered`);
      for (const handler of ["onMouseEnter", "onMouseMove", "onPointerEnter", "onPointerMove", "onMouseOver"]) {
        await act(async () => button!.props[handler]?.({}));
      }
      assert.deepEqual(chosen().map((b) => b.props.className), [], `hovering ${label} made it the keyboard's choice`);
    }
    // ...and the keyboard's choice still shows: ArrowDown marks the first suggestion.
    await act(async () => input().props.onKeyDown({ key: "ArrowDown", preventDefault() {} }));
    assert.equal(chosen().length, 1, "ArrowDown did not mark a suggestion");

    // The keyboard still chooses: reopen, ArrowDown, Enter opens the chef.
    await type("tea "); await debounce();
    await act(async () => pending.at(-1)!.resolve(Response.json({ ...chef, query: "tea" })));
    await act(async () => input().props.onKeyDown({ key: "ArrowDown", preventDefault() {} }));
    await act(async () => input().props.onKeyDown({ key: "Enter", preventDefault() {} }));
    assert.notEqual(destinations.at(-1), "/recipes?q=tea", "ArrowDown then Enter must open the chosen suggestion");
    assert.match(destinations.at(-1) ?? "", /teacher|u-teacher/);

    // A broad drink query no category owns opens the typed drinks list, not whichever route ranked first. GPT's live QA (#1536,
    // 2026-12-25 17:36 ET): a header search for "tea" went to /drinks/detoxes on Enter, pointer or not. "tea" is a keyword of the
    // Caffeinated and Detoxes hubs (and each has a /tea page), so the server marks none of them exact; this is that answer's shape.
    const mixedTea = {
      ...empty, query: "tea",
      users: [{ id: "u-teacher", type: "user", username: "teacher", displayName: "Teacher", avatar: "" }],
      recipes: [{ id: 9, type: "recipe", title: "Tea Loaf", source: "chefsire" }],
      drinks: [
        { id: "detoxes", type: "drink", name: "Detoxes & Cleanses", route: "/drinks/detoxes", matchKind: "category", exact: false },
        { id: "caffeinated", type: "drink", name: "Caffeinated Drinks", route: "/drinks/caffeinated", matchKind: "category", exact: false },
        { id: "ext-1", type: "drink", name: "Green Tea Cooler", route: "/drinks/detoxes", matchKind: "external" },
      ],
    };
    const enterWith = async (typed: string, answer: unknown) => {
      await type(typed); await debounce();
      await act(async () => pending.at(-1)!.resolve(Response.json(answer)));
      await submit();
      return destinations.at(-1);
    };
    // Each case types new text, so each makes (and is answered by) its own request (Greptile, #1924).
    const requests = () => pending.length;
    let sent = requests();
    assert.equal(await enterWith("tea", mixedTea), "/recipes?q=tea", "an ambiguous drink query must not open one category");
    assert.equal(requests(), sent + 1);
    sent = requests();
    const externalOnly = { ...mixedTea, query: "green tea", recipes: [], users: [], drinks: mixedTea.drinks.filter((d) => d.matchKind === "external") };
    assert.equal(await enterWith("green tea", externalOnly), "/recipes?q=green%20tea", "an external drink's best-guess route is not an exact match either");
    assert.equal(requests(), sent + 1);
    // A non-exact drink match does not outrank a review the query names.
    const withReview = { ...mixedTea, query: "tea house", reviews: [{ id: "rv", type: "review", name: "Tea House", route: "/reviews?q=Tea%20House" }] };
    assert.equal(await enterWith("tea house", withReview), "/reviews?q=Tea%20House");
    // ...while the one exact, unambiguous category still opens directly.
    const exactCoffee = { ...mixedTea, query: "coffee", drinks: [{ ...mixedTea.drinks[1], exact: true }, { ...mixedTea.drinks[0], id: "x", exact: false }] };
    sent = requests();
    assert.equal(await enterWith("coffee", exactCoffee), "/drinks/caffeinated");
    assert.equal(requests(), sent + 1);

    await type("failure"); await debounce();
    await act(async () => pending.at(-1)!.resolve(Response.json({ error: "unavailable" }, { status: 503 })));
    assert.doesNotMatch(text(), /drinks\/salad/);
    await type("unmount"); await debounce();
    const last = pending.at(-1)!;
    await act(async () => view!.unmount()); view = undefined;
    assert.equal(last.signal.aborted, true);
  } finally {
    if (view) await act(async () => view!.unmount());
    rmSync(temp, { recursive: true, force: true });
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
