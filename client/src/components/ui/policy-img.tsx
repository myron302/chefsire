import type { ImgHTMLAttributes, ReactNode, VideoHTMLAttributes } from "react";
import { renderableImageSrc, type ImageField } from "@shared/image-source-policy";
import { normalizeMediaUrl } from "@/lib/mediaUrl";
import { useR2PublicBase } from "@/lib/media-sources";

/**
 * The stored address as the page may load it for `field`, or null: render a fallback and request nothing. Every element that puts a
 * member-row address in a `src` goes through this (shared/image-source-policy.ts).
 */
export function usePolicySrc(src: string | null | undefined, field: ImageField): string | null {
  const r2Base = useR2PublicBase();
  return renderableImageSrc(normalizeMediaUrl(src), field, r2Base);
}

type PolicyImgProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  /** Which stored field this address came from: decides the provider hosts allowed (shared/image-source-policy.ts). */
  field: ImageField;
  /** The stored address, exactly as the API returned it. */
  src: string | null | undefined;
  /** A first-party static image to show instead (code-supplied, never member data). */
  fallbackSrc?: string;
  /** What to render instead when there is no `fallbackSrc` (an icon, say). Without either, nothing renders. */
  fallback?: ReactNode;
};

/**
 * An `<img>` for an address that came from a member's row. It renders the address only when the image-source policy allows it for
 * `field`; otherwise it renders `fallbackSrc` or nothing, and no request is made for the stored address.
 */
export function PolicyImg({ field, src, fallbackSrc, fallback, ...rest }: PolicyImgProps) {
  const shown = usePolicySrc(src, field) ?? fallbackSrc;
  return shown ? <img {...rest} src={shown} /> : <>{fallback ?? null}</>;
}

type PolicyVideoProps = Omit<VideoHTMLAttributes<HTMLVideoElement>, "src"> & {
  field: ImageField;
  src: string | null | undefined;
  /** A first-party static IMAGE to show instead of a refused video (code-supplied). Without one, nothing renders. */
  fallbackSrc?: string;
  fallbackClassName?: string;
};

/** A `<video>` for an address from a member's row: the same rule as `PolicyImg`. A refused address renders the fallback image. */
export function PolicyVideo({ field, src, fallbackSrc, fallbackClassName, ...rest }: PolicyVideoProps) {
  const shown = usePolicySrc(src, field);
  if (shown) return <video {...rest} src={shown} />;
  return fallbackSrc ? <img src={fallbackSrc} alt="" className={fallbackClassName ?? rest.className} /> : null;
}
