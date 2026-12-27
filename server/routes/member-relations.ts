// server/routes/member-relations.ts -- mounted at /api/relations
//
// A member's blocks and mutes (see lib/member-relations.ts for what each one does).
//
//   GET    /api/relations                 the viewer's blocked and muted lists, for Settings
//   GET    /api/relations/:userId         { blocking, muting } toward one member, for their profile and post menus
//   PUT    /api/relations/blocks/:userId  block      DELETE  unblock
//   PUT    /api/relations/mutes/:userId   mute       DELETE  unmute
//
// The viewer is always the signed-in member. A target that does not exist answers 404; yourself answers 400. Nothing
// here ever says whether the target has blocked the viewer.

import { Router } from "express";
import { requireAuth } from "../middleware";
import { storage } from "../storage";
import { initGuard } from "../lib/retryable-init";
import {
  blockMember,
  listRelations,
  memberRelationsInit,
  muteMember,
  relationTo,
  unblockMember,
  unmuteMember,
} from "../lib/member-relations";

const r = Router();

// After authentication, on the routes only: an anonymous caller can neither start the DDL nor learn its state.
const ready = initGuard(memberRelationsInit, { message: "Blocking and muting are not available right now", code: "relations_unavailable" });

/** The target, or an answer already sent. */
async function target(req: any, res: any): Promise<string | null> {
  const viewerId = req.user!.id as string;
  const targetId = String(req.params.userId ?? "");
  if (!targetId) {
    res.status(400).json({ message: "userId is required" });
    return null;
  }
  if (targetId === viewerId) {
    res.status(400).json({ message: "You can't block or mute yourself" });
    return null;
  }
  if (!(await storage.getUser(targetId))) {
    res.status(404).json({ message: "User not found" });
    return null;
  }
  return targetId;
}

r.get("/", requireAuth, ready, async (req, res) => {
  res.json(await listRelations(req.user!.id));
});

r.get("/:userId", requireAuth, ready, async (req, res) => {
  const targetId = await target(req, res);
  if (!targetId) return;
  res.json(await relationTo(req.user!.id, targetId));
});

r.put("/blocks/:userId", requireAuth, ready, async (req, res) => {
  const targetId = await target(req, res);
  if (!targetId) return;
  await blockMember(req.user!.id, targetId);
  res.json(await relationTo(req.user!.id, targetId));
});

r.delete("/blocks/:userId", requireAuth, ready, async (req, res) => {
  const targetId = await target(req, res);
  if (!targetId) return;
  await unblockMember(req.user!.id, targetId);
  res.json(await relationTo(req.user!.id, targetId));
});

r.put("/mutes/:userId", requireAuth, ready, async (req, res) => {
  const targetId = await target(req, res);
  if (!targetId) return;
  await muteMember(req.user!.id, targetId);
  res.json(await relationTo(req.user!.id, targetId));
});

r.delete("/mutes/:userId", requireAuth, ready, async (req, res) => {
  const targetId = await target(req, res);
  if (!targetId) return;
  await unmuteMember(req.user!.id, targetId);
  res.json(await relationTo(req.user!.id, targetId));
});

export default r;
