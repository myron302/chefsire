import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./settings.tsx", import.meta.url), "utf8");
const privacyStart = source.indexOf('<TabsContent value="privacy">');
const privacyEnd = source.indexOf("</TabsContent>", privacyStart);
const privacyTab = source.slice(privacyStart, privacyEnd);
function handler(name: string) {
  const start = source.indexOf(`  const ${name} = async () => {`);
  assert.ok(start >= 0, `${name} missing`);
  return source.slice(start, source.indexOf("\n  };", start));
}

test("privacy settings do not advertise unimplemented visibility or DM preferences", () => {
  assert.ok(privacyStart >= 0 && privacyEnd > privacyStart, "privacy tab missing");
  for (const label of ["Public Profile", "Show Email", "Allow Messages", "Save Privacy Settings"]) {
    assert.ok(!privacyTab.includes(label), `unsupported control remains: ${label}`);
  }
  assert.doesNotMatch(source, /\b(?:profilePublic|setPrivacy)\b/);
  assert.match(privacyTab, /Email visibility and direct-message preferences are not available to change here yet\./);
});

test("real private-account control requires a known confirmed account and an explicit changed choice", () => {
  assert.match(privacyTab, /<SharedSocialControls\s*\/>/);
  assert.match(source, /sessionStatus === "authenticated" && typeof user\?\.isPrivate === "boolean"/);
  assert.match(source, /privacyDraft\.userId === user\?\.id &&\s*privacyDraft\.original === knownPrivacy/);
  assert.match(source, /setPrivacyDraft\(desired === knownPrivacy \? null :/);
  assert.match(source, /onSave=\{handleSavePrivacy\}/);
  assert.match(source, /canSave=\{!!activePrivacyDraft\}/);
  assert.match(source, /<Button onClick=\{onSave\} disabled=\{disabled \|\| !canSave\}/);
  assert.match(source, /<FollowRequestsPanel\s*\/>/);
});

test("saving unrelated profile fields cannot overwrite account privacy; explicit privacy save writes only isPrivate", () => {
  assert.doesNotMatch(handler("handleSaveProfile"), /\bisPrivate\b/);
  const privacy = handler("handleSavePrivacy");
  assert.match(privacy, /if \(!user\?\.id \|\| knownPrivacy === null \|\| !activePrivacyDraft \|\| privacySaving\) return/);
  assert.match(privacy, /body: JSON\.stringify\(\{ isPrivate: desired \}\)/);
  assert.match(privacy, /!response\.ok \|\| data\?\.user\?\.id !== userId \|\| data\.user\.isPrivate !== desired/);
  assert.match(privacy, /await refreshUser\(refreshed => refreshed\.id === userId && refreshed\.isPrivate === desired\)/);
  assert.match(privacy, /setPrivacyRefreshBlockedFor\(userId\)/);
  assert.doesNotMatch(privacy, /\bupdateUser\s*\(/);
});
