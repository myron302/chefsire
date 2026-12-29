/**
 * Exercise the actual boot diagnostic without starting the app or reading
 * the current environment. Only synthetic values and an in-memory console.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const start = source.indexOf("// OpenAI key check");
const end = source.indexOf("\nconst server = app.listen(", start);
assert.ok(start >= 0 && end > start, "find actual boot diagnostic");
const stanza = source.slice(start, end);
const missing = "⚠️  WARNING: OPENAI_API_KEY is not set — AI nutrition lookup will use built-in fallback data.";
const present = "✓ OPENAI_API_KEY is configured";

function capture(key: string | undefined) {
  const lines: { level: string; text: string }[] = [];
  runInNewContext(stanza, {
    process: { env: key === undefined ? {} : { OPENAI_API_KEY: key } },
    console: {
      warn: (text: string) => lines.push({ level: "warn", text }),
      log: (text: string) => lines.push({ level: "log", text }),
    },
  });
  return lines;
}

test("legacy and project-style synthetic keys produce only a configured status", () => {
  for (const key of ["sk-ABCD-SYNTHETIC-NOT-A-KEY", "sk-proj-SYNTHETIC-NOT-A-KEY", "xyz"]) {
    // Exact shape; never emit key or captured diagnostic in a failing assertion.
    const lines = capture(key);
    assert.equal(lines.length === 1 && lines[0].level === "log" && lines[0].text === present, true,
      "configured diagnostic must not include any key value or prefix");
  }
});

test("missing, empty and whitespace-only keys produce the existing fallback warning", () => {
  for (const key of [undefined, "", " \t "]) {
    const lines = capture(key);
    assert.equal(lines.length === 1 && lines[0].level === "warn" && lines[0].text === missing, true);
  }
});
