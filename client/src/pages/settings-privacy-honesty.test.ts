import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./settings.tsx", import.meta.url), "utf8");
const privacyStart = source.indexOf('<TabsContent value="privacy">');
const privacyEnd = source.indexOf("</TabsContent>", privacyStart);
const privacyTab = source.slice(privacyStart, privacyEnd);

test("privacy settings do not advertise unimplemented visibility or DM preferences", () => {
  assert.ok(privacyStart >= 0 && privacyEnd > privacyStart, "privacy tab missing");
  for (const label of ["Public Profile", "Show Email", "Allow Messages", "Save Privacy Settings"]) {
    assert.ok(!privacyTab.includes(label), `unsupported control remains: ${label}`);
  }
  assert.doesNotMatch(source, /\b(?:profilePublic|setPrivacy)\b/);
  assert.match(privacyTab, /Email visibility and direct-message preferences are not available to change here yet\./);
});

test("the real private-account control and follow requests remain wired in Settings > Privacy", () => {
  assert.match(privacyTab, /<SharedSocialControls\s*\/>/);
  assert.match(source, /<AccountPrivacySection\s+isPrivate=\{profile\.isPrivate\}\s+onToggle=\{[^\n]+\}\s+onSave=\{handleSaveProfile\}/);
  assert.match(source, /<Button onClick=\{onSave\} disabled=\{isSaving\}[^>]*>[\s\S]*?Save privacy/);
  assert.match(source, /body: JSON\.stringify\(\{[\s\S]*?isPrivate: profile\.isPrivate,/);
  assert.match(source, /<FollowRequestsPanel\s*\/>/);
});
