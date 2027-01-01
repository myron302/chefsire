import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ORIGIN = "https://chefsire.test";

test("review summary uses the authorized list, fails honestly, and isolates recipe/viewer switches", async () => {
  const esbuild = await import("esbuild");
  const build = await esbuild.build({
    stdin: { contents: `
      import React, { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
      import { UserContext } from "@/contexts/UserContext";
      import { RecipeReviews } from "@/components/RecipeReviews";
      function Harness() {
        const [recipeId, setRecipeId] = useState("one");
        const [user, setUser] = useState(null);
        const noop = () => {};
        const value = { user, loading: false, login: async () => ({ ok: true }), logout: noop, signup: async () => ({ ok: true }), updateUser: noop, refreshUser: async () => {}, sessionStatus: user ? "authenticated" : "anonymous", retrySession: noop };
        return <UserContext.Provider value={value}>
          {["one","empty","multi","error","malformed","slow"].map(id => <button key={id} onClick={() => setRecipeId(id)}>{id}</button>)}
          <button onClick={() => setUser({id:"viewer-2"})}>Change viewer</button>
          <RecipeReviews recipeId={recipeId} averageRating={4.9} reviewCount={99} />
        </UserContext.Provider>;
      }
      createRoot(document.getElementById("root")).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><Harness /></QueryClientProvider>);
    `, resolveDir: path.join(ROOT,"client/src"), loader:"tsx" },
    bundle:true, write:false, format:"iife", jsx:"automatic", platform:"browser",
    alias:{"@":path.join(ROOT,"client/src"),"@shared":path.join(ROOT,"shared")},
    define:{"process.env.NODE_ENV":'"production"', "import.meta.env":"{}"}, logLevel:"silent",
    loader:{".png":"dataurl",".svg":"dataurl",".jpg":"dataurl",".webp":"dataurl"},
  });
  const {chromium} = await import("playwright");
  const browser = await chromium.launch();
  let releaseSlow: () => void = () => {};
  const slow = new Promise<void>(resolve => { releaseSlow = resolve; });
  try {
    const page = await browser.newPage({viewport:{width:390,height:800}});
    // Simulate a response that cannot be cancelled once the transport has accepted it.
    // All other fetches retain their normal abort semantics. The marker is set only
    // after the delayed response body is consumed and the browser has had a render turn.
    await page.addInitScript(() => {
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        if (typeof input !== "string" || !input.endsWith("/api/reviews/recipe/slow")) {
          return originalFetch(input, init);
        }
        const response = await originalFetch(input, { ...init, signal: undefined });
        const readJson = response.json.bind(response);
        response.json = async () => {
          const data = await readJson();
          requestAnimationFrame(() => requestAnimationFrame(() => {
            document.documentElement.dataset.slowReviewSettled = "true";
          }));
          return data;
        };
        return response;
      };
    });
    let oneCalls=0;
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== ORIGIN) return route.fulfill({status:404,body:""});
      if (url.pathname === "/app.js") return route.fulfill({contentType:"text/javascript",body:build.outputFiles[0].text});
      if (url.pathname.startsWith("/api/reviews/recipe/")) {
        const id=url.pathname.split("/").pop();
        const mk=(rating:number,index:number)=>({id:id+"-"+index, recipeId:id, userId:"author", rating, reviewText:id+" review "+index, helpfulCount:0, createdAt:"2026-01-01", updatedAt:"2026-01-01", user:{id:"author",username:"author",displayName:"Author"},photos:[]});
        if (id==="error") return route.fulfill({status:503,contentType:"application/json",body:"{}"});
        if (id==="malformed") return route.fulfill({contentType:"application/json",body:"{}"});
        let list: unknown[] = [];
        if (id==="one") { oneCalls++; list=oneCalls===1?[mk(5,0)]:[mk(2,0)]; }
        if (id==="multi") list=[mk(5,0),mk(3,1)];
        if (id==="slow") { await slow; list=[mk(1,0)]; }
        try { await route.fulfill({contentType:"application/json",body:JSON.stringify(list)}); } catch(error) { if(id!=="slow")throw error; }
        return;
      }
      if (url.pathname.startsWith("/api/")) return route.fulfill({status:404,body:"{}"});
      return route.fulfill({contentType:"text/html",body:'<!doctype html><div id="root"></div><script src="/app.js"></script>'});
    });
    await page.goto(ORIGIN);
    await page.getByText("1 review",{exact:true}).waitFor();
    assert.equal(await page.getByText("5.0",{exact:true}).count(),1);
    assert.equal(await page.getByText("99 reviews",{exact:true}).count(),0);
    await page.getByRole("button",{name:"Change viewer",exact:true}).click();
    await page.getByText("2.0",{exact:true}).waitFor();
    assert.equal(await page.getByText("5.0",{exact:true}).count(),0);
    await page.getByRole("button",{name:"multi",exact:true}).click();
    await page.getByText("2 reviews",{exact:true}).waitFor();
    assert.equal(await page.getByText("4.0",{exact:true}).count(),1);
    const slowRequest = page.waitForRequest(req=>req.url().endsWith("/recipe/slow"));
    await page.getByRole("button",{name:"slow",exact:true}).click();
    await slowRequest;
    await page.getByText("Loading ratings…",{exact:true}).waitFor();
    assert.equal(await page.getByText("2 reviews",{exact:true}).count(),0);
    await page.getByRole("button",{name:"empty",exact:true}).click();
    await page.getByText("0 reviews",{exact:true}).waitFor();
    const lateResponse = page.waitForResponse(res => res.url().endsWith("/recipe/slow"));
    releaseSlow();
    const response = await lateResponse;
    assert.equal(response.status(), 200);
    assert.equal(await response.finished(), null, "held response must finish in the browser");
    await page.waitForFunction(() => document.documentElement.dataset.slowReviewSettled === "true");
    assert.equal(await page.getByText("slow review 0",{exact:true}).count(),0);
    assert.equal(await page.getByText("Not rated",{exact:true}).count(),1);
    assert.equal(await page.getByText("0 reviews",{exact:true}).count(),1);
    assert.equal(await page.getByText("No reviews yet. Be the first to review this recipe!",{exact:true}).count(),1);
    for (const id of ["error","malformed"]) {
      await page.getByRole("button",{name:id,exact:true}).click();
      await page.getByText("Ratings unavailable",{exact:true}).waitFor();
      await page.getByText("Reviews could not be loaded.",{exact:true}).waitFor();
      assert.equal(await page.getByText("0 reviews",{exact:true}).count(),0);
      assert.equal(await page.getByText("No reviews yet. Be the first to review this recipe!",{exact:true}).count(),0);
    }
  } finally { releaseSlow(); await browser.close(); }
});
