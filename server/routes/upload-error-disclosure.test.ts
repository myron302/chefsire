/**
 * A filesystem failure while an upload is staged is answered with a fixed message, never with the error's text.
 *
 * Codex on #1790: routes/error-detail-sweep.test.ts sends JSON, so it never reaches a multipart handler, and its canary is only in
 * database errors. POST /api/upload stages the file with multer's disk storage; when that write failed (the staging directory gone,
 * a full disk, a permission change) the route answered 400 with `err.message`, which is the operating system's text and names the
 * staging path: `ENOENT: no such file or directory, open '/tmp/.../chefsire-upload-staging/chefsire-upload-<uuid>'`.
 *
 * The real router over a real server. The staging directory lives under a TMPDIR this test owns, and is removed before the upload.
 */
import "../test-support/accept-test-sessions";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

process.env.NODE_ENV = "test";
// Read at import by services/upload-staging (os.tmpdir()) and by the upload modules (UPLOADS_DIR): set before either is imported.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "chefsire-upload-disclosure-"));
const marker = path.basename(scratch);
process.env.TMPDIR = scratch;
process.env.UPLOADS_DIR = path.join(scratch, "uploads");
fs.mkdirSync(process.env.UPLOADS_DIR);
for (const name of ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_BASE_URL"]) delete process.env[name];

const express = (await import("express")).default;
const { signAuthToken } = await import("../lib/jwt-config");
const { UPLOAD_STAGING_DIR } = await import("../services/upload-staging");
const uploadRouter = (await import("./upload")).default;

const TOKEN = signAuthToken({ id: "11111111-1111-4111-8111-111111111111", av: 1 });
let server: http.Server;
let origin: string;

before(async () => {
  const app = express();
  app.use("/api/upload", uploadRouter);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(scratch, { recursive: true, force: true });
});

function upload(type: string): Promise<{ status: number; text: string }> {
  const form = new FormData();
  form.append("file", new Blob([Buffer.from("%PDF-1.4\n%%EOF\n")], { type }), "doc.pdf");
  return fetch(`${origin}/api/upload`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: form })
    .then(async (r) => ({ status: r.status, text: await r.text() }));
}

test("the staging directory is the one this test owns, so removing it really breaks the write", () => {
  assert.ok(UPLOAD_STAGING_DIR.includes(marker), `staging dir ${UPLOAD_STAGING_DIR} is not under this test's TMPDIR`);
});

test("a staged write that fails is a 500 with a fixed message; the type refusal keeps its own text", async () => {
  // The caller's mistake keeps its message: the filter's refusal is written for them.
  const refused = await upload("application/x-msdownload");
  assert.equal(refused.status, 400, refused.text);
  assert.match(refused.text, /Invalid file type/);

  fs.rmSync(UPLOAD_STAGING_DIR, { recursive: true, force: true });
  const quiet = console.error;
  console.error = () => undefined;
  try {
    const failed = await upload("application/pdf");
    assert.equal(failed.status, 500, failed.text);
    assert.deepEqual(JSON.parse(failed.text), { ok: false, error: "Upload failed" });
    for (const leaked of [marker, "ENOENT", "chefsire-upload-staging", "open '"]) {
      assert.ok(!failed.text.includes(leaked), `the answer carries the system error's text (${leaked}): ${failed.text}`);
    }
  } finally {
    console.error = quiet;
  }
});
