import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../dist/public");
const ORIGIN = "https://chefsire.test";
const TYPES: Record<string, string> = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp",
  ".woff2": "font/woff2", ".json": "application/json",
};

test("built public profile uses real counts, handles unavailable values and refetches the submitted profile after follow/unfollow", async () => {
  assert.ok(fs.existsSync(path.join(DIST, "index.html")), "build the client before the browser check");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
      const context = await browser.newContext({ viewport, serviceWorkers: "block" });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(15000);
        const viewer = { id: "fixture-viewer", username: "fixtureviewer", displayName: "Fixture Viewer", email: "viewer@example.test", isPrivate:false, avatar:null, bio:"Fixture" };
        const targetId = "fixture-target";
        // Different route key and resolved ID exercise exact target AND exact profile-query invalidation.
        const profileKey = "fixture-route";
        const writes: string[] = [];
        const forbidden: string[] = [];
        let following = false;
        let followerCount = 7;
        let reads = 0;
        const json = (body: unknown) => JSON.stringify(body);
        const profile = { id: targetId, username:"fixturetarget", displayName:"Fixture Target", bio:"Fixture", avatar:null, isPrivate:false, isChef:false };
        await context.route("**/*", async route => {
          const req=route.request(), url=new URL(req.url()), p=url.pathname;
          // Synthetic browser only: no provider, production, or other network requests can leave this test.
          if(url.origin!==ORIGIN) { if(req.method()!=="GET")forbidden.push(req.method()+" "+url.origin);return route.abort(); }
          const reply=(value:unknown,status=200)=>route.fulfill({status,contentType:"application/json",body:json(value)});
          if(p==="/api/follows/"+targetId && ["POST","DELETE"].includes(req.method())) {
            writes.push(req.method()+" "+p);
            following=req.method()==="POST";
            followerCount=following?8:7;
            return reply({status:following?"following":"unfollowed"});
          }
          if(req.method()!=="GET"){forbidden.push(req.method()+" "+p);return reply({},403);}
          if(p==="/api/auth/me")return reply({success:true,user:viewer});
          if(p==="/api/users/"+profileKey){reads++;return reply({...profile,followersCount:followerCount,followingCount:0});}
          if(p==="/api/users/fixture-missing")return reply({...profile,id:"fixture-missing",followingCount:null});
          if(p==="/api/users/fixture-invalid")return reply({...profile,id:"fixture-invalid",followersCount:-1,followingCount:"450"});
          if(p.startsWith("/api/follows/status/"))return reply({isFollowing:p.endsWith(targetId)&&following,isRequested:false,isPrivate:false});
          if(p.startsWith("/api/"))return reply([]);
          let file=path.resolve(DIST,"."+p);
          if(file!==DIST&&!file.startsWith(DIST+path.sep))return route.fulfill({status:403,body:""});
          if(!fs.existsSync(file)||fs.statSync(file).isDirectory())file=path.join(DIST,"index.html");
          return route.fulfill({contentType:TYPES[path.extname(file)]??"application/octet-stream",body:fs.readFileSync(file)});
        });
        const followers=page.getByTestId("profile-followers-count");
        const followingCount=page.getByTestId("profile-following-count");
        const show=async (f:string,g:string)=>{
          await followers.filter({hasText:f}).waitFor({timeout:60000});
          await followingCount.filter({hasText:g}).waitFor({timeout:60000});
          assert.equal((await followers.innerText()).trim(),f);
          assert.equal((await followingCount.innerText()).trim(),g);
        };
        const status=page.waitForResponse(r=>r.url()===ORIGIN+"/api/follows/status/"+targetId);
        await page.goto(ORIGIN+"/profile/"+profileKey);
        await status;
        await show("7 Followers","0 Following");
        const before=reads;
        await page.getByRole("button",{name:"Follow",exact:true}).click();
        await show("8 Followers","0 Following");
        assert.ok(reads>before,"a successful follow refreshes the exact mounted profile query");
        const afterFollow=reads;
        await page.getByRole("button",{name:"Unfollow",exact:true}).click();
        await show("7 Followers","0 Following");
        assert.ok(reads>afterFollow,"unfollow refreshes counts too");
        assert.deepEqual(writes,["POST /api/follows/"+targetId,"DELETE /api/follows/"+targetId]);
        await page.goto(ORIGIN+"/profile/fixture-missing");
        await show("Followers unavailable","Following unavailable");
        await page.goto(ORIGIN+"/profile/fixture-invalid");
        await show("Followers unavailable","Following unavailable");
        assert.deepEqual(forbidden,[],"no external/other mutation requests");
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
});
