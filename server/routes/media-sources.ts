import { Router } from "express";
import { normalizeR2PublicBase } from "@shared/image-source-policy";

/**
 * GET /api/media/sources (public). The one runtime fact the client's image-source policy cannot know at build time: the R2 public base
 * that member uploads are served from. That base is already public, because it is the start of every uploaded image's address, and
 * this answers nothing else: no bucket, endpoint or credential. Without it, the client would show a placeholder for every R2 upload.
 */
const router = Router();

router.get("/sources", (_req, res) => {
  res.set("Cache-Control", "public, max-age=300");
  res.json({ ok: true, r2PublicBaseUrl: normalizeR2PublicBase(process.env.R2_PUBLIC_BASE_URL) });
});

export default router;
