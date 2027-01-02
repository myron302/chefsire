import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ORIGIN = "https://chefsire.test";

test("mounted Settings privacy intent survives refresh and ordinary profile saves, and uncertain preferences are disabled", async () => {
  const esbuild = await import("esbuild");
  const build = await esbuild.build({
    stdin: { contents: `
      import React from "react";
      import { createRoot } from "react-dom/client";
      import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
      import { UserProvider, useUser } from "@/contexts/UserContext";
      import SettingsPage from "@/pages/settings";
      function Witness() {
        const {user, loading, sessionStatus}=useUser();
        if (loading || sessionStatus !== "authenticated" || !user) return <p>Checking fixture session</p>;
        return <><output data-testid="session-privacy">{String(user.isPrivate)}</output><SettingsPage /></>;
      }
      createRoot(document.getElementById("root")).render(
        <QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
          <UserProvider><Witness /></UserProvider>
        </QueryClientProvider>);
    `, resolveDir:path.join(ROOT,"client/src"),loader:"tsx" },
    bundle:true,write:false,format:"iife",jsx:"automatic",platform:"browser",
    alias:{"@":path.join(ROOT,"client/src"),"@shared":path.join(ROOT,"shared")},
    define:{"process.env.NODE_ENV":'"production"',"import.meta.env":"{}"},logLevel:"silent",
    loader:{".png":"dataurl",".svg":"dataurl",".jpg":"dataurl",".webp":"dataurl"},
  });
  const { chromium }=await import("playwright");
  const browser=await chromium.launch();
  try {
    for (const mode of ["success","mismatch","refresh-fails","refresh-mismatch","unknown"] as const) {
      const context=await browser.newContext({viewport:{width:390,height:800}});
      try {
        const page=await context.newPage();
        page.setDefaultTimeout(10000);
        const member: Record<string,unknown>={id:"fixture-member",email:"fixture@example.test",username:"fixturecook",displayName:"Fixture Cook",bio:"",avatar:null,phone:null,
          specialty:null,cateringEnabled:false,cateringLocation:null,cateringLatitude:null,cateringLongitude:null,cateringRadius:null,cateringBio:null,cateringAvailable:false};
        if(mode!=="unknown") member.isPrivate=false;
        const writes: Record<string,unknown>[]=[];
        const forbidden: string[]=[];
        let failRefresh=false;
        await page.route("**/*",async route=>{
          const req=route.request(),url=new URL(req.url());
          if(url.origin!==ORIGIN) { forbidden.push(req.method()+" "+url.origin);return route.abort(); }
          const json=(value:unknown,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(value)});
          if(req.method()==="PUT" && url.pathname==="/api/users/fixture-member"){
            const body=req.postDataJSON() as Record<string,unknown>;
            writes.push(body);
            if(mode==="mismatch" && "isPrivate" in body)return json({user:{...member}});
            Object.assign(member,body);
            if(mode==="refresh-fails" && "isPrivate" in body)failRefresh=true;
            return json({user:{...member}});
          }
          if(req.method()!=="GET"){forbidden.push(req.method()+" "+url.pathname);return json({},403);}
          if(url.pathname==="/api/auth/me"){
            if(failRefresh)return json({},503);
            if(mode==="refresh-mismatch" && writes.some(write=>"isPrivate" in write)){
              return json({user:{...member,isPrivate:false}});
            }
            return json({user:{...member}});
          }
          if(url.pathname==="/api/follows/requests/incoming")return json({requests:[]});
          if(url.pathname==="/app.js")return route.fulfill({contentType:"text/javascript",body:build.outputFiles[0].text});
          if(url.pathname==="/settings")return route.fulfill({contentType:"text/html",body:'<!doctype html><div id="root"></div><script src="/app.js"></script>'});
          return json({},404);
        });
        await page.goto(ORIGIN+"/settings");
        const tab=(name:string)=>page.getByRole("tab",{name,exact:true});
        const button=(name:string)=>page.getByRole("button",{name,exact:true});
        await tab("Privacy").click();
        await page.getByText("Email visibility and direct-message preferences are not available to change here yet.",{exact:true}).waitFor();
        for(const label of ["Public Profile","Show Email","Allow Messages","Save Privacy Settings"])assert.equal(await page.getByText(label,{exact:true}).count(),0);
        const save=button("Save privacy");
        assert.equal(await save.isDisabled(),true);
        if(mode==="unknown"){
          assert.equal(await button("Unavailable").isDisabled(),true);
          assert.equal(writes.length,0);
        }else{
          await button("Public").click();
          await button("Private").waitFor();
          assert.equal(await save.isEnabled(),true);
          assert.equal(writes.length,0,"changing a draft is not saving");
          await save.click();
          if(mode==="success"){
            await page.getByTestId("session-privacy").filter({hasText:/^true$/}).waitFor();
            await page.waitForFunction(()=>Array.from(document.querySelectorAll("button")).some(b=>b.textContent?.trim()==="Save privacy" && b.disabled));
            assert.deepEqual(writes,[{isPrivate:true}]);
            await page.reload();
            await page.getByTestId("session-privacy").filter({hasText:/^true$/}).waitFor();
            await tab("Profile").click();
            await button("Private").waitFor();
            await page.getByLabel("Display Name").fill("Updated fixture");
            const saveProfile=button("Save Profile");
            const first=page.waitForResponse(res=>res.request().method()==="PUT" && res.url().endsWith("/api/users/fixture-member"));
            const contextWrite=page.waitForResponse(res=>res.request().method()==="PUT" && res.url().endsWith("/api/users/fixture-member") && Object.prototype.hasOwnProperty.call(res.request().postDataJSON(),"phone"));
            await saveProfile.click();await Promise.all([first,contextWrite]);
            await saveProfile.waitFor();
            // Both the profile handler and the real context updater persist profile fields.
            assert.equal(writes.length,3);
            assert.ok(writes.slice(1).every(w=>!("isPrivate" in w)),"an unrelated save must never resend privacy");
            assert.equal(member.isPrivate,true);
            await tab("Privacy").click();
            await button("Private").waitFor();
            assert.equal(await save.isDisabled(),true);
          }else{
            await button("Unavailable").waitFor();
            assert.equal(await button("Unavailable").isDisabled(),true);
            assert.equal(await save.isDisabled(),true);
            assert.deepEqual(writes,[{isPrivate:true}]);
          }
        }
        assert.deepEqual(forbidden,[],"no external or unrelated mutation requests");
      }finally{await context.close();}
    }
  }finally{await browser.close();}
});
