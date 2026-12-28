import { useSyncExternalStore } from "react";
import { normalizeR2PublicBase } from "@shared/image-source-policy";

/**
 * The R2 public base for the image-source policy, fetched once from `GET /api/media/sources`. Until it arrives (or if it fails) it is
 * null, so an R2 upload shows the placeholder briefly instead of being loaded on trust; `/uploads/...` and the other first-party
 * shapes do not wait for it.
 */
let r2PublicBase: string | null = null;
let requested = false;
const listeners = new Set<() => void>();

function load(): void {
  if (requested || typeof fetch !== "function") return;
  requested = true;
  fetch("/api/media/sources", { credentials: "omit" })
    .then((response) => (response.ok ? response.json() : null))
    .then((body: { r2PublicBaseUrl?: unknown } | null) => {
      r2PublicBase = normalizeR2PublicBase(body?.r2PublicBaseUrl);
      if (r2PublicBase) listeners.forEach((listener) => listener());
    })
    .catch(() => undefined);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  load();
  return () => listeners.delete(listener);
}

export function useR2PublicBase(): string | null {
  return useSyncExternalStore(subscribe, () => r2PublicBase, () => null);
}
