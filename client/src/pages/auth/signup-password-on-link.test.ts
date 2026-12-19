import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * The password is chosen once, on the emailed link. The signup page used to require one, send it, and say "use the link ...
 * to choose your password" -- and the link then REPLACED it (POST /auth/verify-email, the pre-hijack rule). So the member typed
 * a password that was thrown away. The server side is proved in auth-account-prehijack.test.ts (P1-P3); this pins the page.
 */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("the signup page asks for no password and sends none", () => {
  const signup = read("./signup.tsx");
  // The only password input left is the hidden autofill sink, which is never read or sent.
  const passwordInputs = [...signup.matchAll(/<input[^>]*type=\{?["'`]?(?:password|\{showPassword)[^>]*>/gs)].map((m) => m[0]);
  assert.equal(passwordInputs.length, 1, `password inputs: ${passwordInputs.join("\n")}`);
  assert.match(passwordInputs[0], /name="fake-pass"/);
  assert.match(passwordInputs[0], /className="hidden"/);
  assert.doesNotMatch(signup, /formData\.append\(\s*['"]password['"]/, "the form does not send a password");
  assert.doesNotMatch(signup, /setPassword|signup_password|Password is required/, "no password state, field or rule");
  assert.match(signup, /you choose your password when you open it/);
});

test("the pages after signup say the password is chosen on the link", () => {
  assert.match(read("./verify-email.tsx"), /Open the link in the email and choose your password/);
  assert.match(read("./login.tsx"), /Open the link we emailed you to choose your password first/);
  assert.match(read("../../../../server/utils/mailer.ts"), /verify your email address and choose your password/);
});
