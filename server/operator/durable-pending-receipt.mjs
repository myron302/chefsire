import { constants } from "node:fs";
import { open, link, unlink, lstat, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { createHash, randomUUID } from "node:crypto";

const validId = s => typeof s === "string" && /^[a-z0-9][a-z0-9-]{1,79}$/.test(s);
const digest = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

/** Persist a pending record before COMMIT. Result is never an applied attestation. */
export async function persistPendingReceipt(directory, receipt, images, hooks = {}) {
  // Capture inputs synchronously; use one validated value for the name and envelope.
  receipt = receipt && {...receipt};
  const beforeFileSync = hooks.beforeFileSync;
  const beforeDirSync = hooks.beforeDirSync;
  if (receipt?.status !== "pending" || receipt?.applyAuthority !== false || !validId(receipt?.id) ||
      !digest(receipt?.targetSha) || !digest(receipt?.scopeSha) ||
      !digest(receipt?.beforeSha) || !digest(receipt?.afterSha) ||
      Object.keys(receipt).sort().join(",") !== "afterSha,applyAuthority,beforeSha,id,scopeSha,status,targetSha")
    throw Error("Invalid pending receipt scope");
  // Images are exact bytes from the caller's scoped, schema-validated observations,
  // not arbitrary DB output or credentials. Store both inline as an indivisible envelope.
  if (!images || Object.keys(images).sort().join(",") !== "after,before" ||
      ![images.before, images.after].every(b => Buffer.isBuffer(b) && b.length > 0 && b.length <= 8 * 1024 * 1024))
    throw Error("Invalid pending row images");
  const before = Buffer.from(images.before), after = Buffer.from(images.after);
  if (sha(before) !== receipt.beforeSha || sha(after) !== receipt.afterSha)
    throw Error("Pending row image digest differs");
  const bytes = Buffer.from(JSON.stringify({ receipt, images: {
    before: before.toString("base64"), after: after.toString("base64"),
  } })+"\n");
  if (typeof directory !== "string" || !isAbsolute(directory) || await realpath(directory) !== directory)
    throw Error("Expected an exact private receipt directory");
  const info = await lstat(directory);
  if (!info.isDirectory() || (info.mode & 0o7777) !== 0o700 || info.uid !== process.getuid())
    throw Error("Receipt directory must be owned and private");
  const dir = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  const fdPath = "/proc/self/fd/"+dir.fd;
  const finalPath = join(fdPath, receipt.id+".pending.json");
  const temp = join(fdPath, "."+randomUUID()+".pending.tmp");
  let file, created = false, linked = false, durable = false;
  const assertDestination = async () => {
    const current = await lstat(directory);
    if (!current.isDirectory() || current.dev !== info.dev || current.ino !== info.ino ||
        (current.mode & 0o7777) !== 0o700 || current.uid !== process.getuid())
      throw Error("Receipt directory changed");
  };
  try {
    const pinned = await dir.stat();
    if (pinned.dev !== info.dev || pinned.ino !== info.ino || (pinned.mode & 0o7777) !== 0o700 ||
        pinned.uid !== process.getuid()) throw Error("Receipt directory changed");
    file = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    created = true;
    await file.writeFile(bytes);
    await beforeFileSync?.();
    await file.sync();
    await file.close(); file = undefined;
    await assertDestination();
    await link(temp, finalPath);
    linked = true;
    await unlink(temp);
    created = false;
    await beforeDirSync?.();
    await dir.sync();
    await assertDestination();
    durable = true;
    return { pendingSha: sha(bytes), status: "pending", liveAttestation: false };
  } catch(error) {
    if (linked && !durable) throw new Error("Receipt linked but durability unconfirmed; refuse commit or retry", { cause:error });
    throw error;
  } finally {
    if (file) await file.close().catch(()=>{});
    if (created) await unlink(temp).catch(()=>{});
    await dir.close().catch(()=>{});
  }
}
