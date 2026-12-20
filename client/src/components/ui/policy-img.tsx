import type { ImgHTMLAttributes } from "react";
import { renderableImageSrc, type ImageField } from "@shared/image-source-policy";
import { normalizeMediaUrl } from "@/lib/mediaUrl";
import { useR2PublicBase } from "@/lib/media-sources";

type PolicyImgProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  /** Which stored field this address came from: decides the provider hosts allowed (shared/image-source-policy.ts). */
  field: ImageField;
  /** The stored address, exactly as the API returned it. */
  src: string | null | undefined;
  /** A first-party static image to show instead (code-supplied, never member data). Without one, nothing renders. */
  fallbackSrc?: string;
};

/**
 * An `<img>` for an address that came from a member's row. It renders the address only when the image-source policy allows it for
 * `field`; otherwise it renders `fallbackSrc` or nothing, and no request is made for the stored address.
 */
export function PolicyImg({ field, src, fallbackSrc, ...rest }: PolicyImgProps) {
  const r2Base = useR2PublicBase();
  const shown = renderableImageSrc(normalizeMediaUrl(src), field, r2Base) ?? fallbackSrc;
  return shown ? <img {...rest} src={shown} /> : null;
}
