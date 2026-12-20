import type { Ref, VideoHTMLAttributes } from "react";
import { usePolicySrc } from "@/components/ui/policy-img";
import { MEDIA_PLACEHOLDER } from "@/lib/image-fallback";

type BiteMediaProps = {
  /** The stored `stories.image_url`, exactly as `/api/bites/active` returned it. */
  src: string | null | undefined;
  type: "image" | "video";
  alt: string;
  className?: string;
  /** React 18 does not pass `ref` to a function component, so the video's ref travels as its own prop. */
  videoRef?: Ref<HTMLVideoElement>;
  videoProps?: Omit<VideoHTMLAttributes<HTMLVideoElement>, "src">;
};

/**
 * A Bite's picture or video. It renders the stored address only when the image-source policy allows it for `story`
 * (shared/image-source-policy.ts); otherwise the first-party placeholder shows and no request is made for the stored address.
 */
export function BiteMedia({ src, type, alt, className, videoRef, videoProps }: BiteMediaProps) {
  const shown = usePolicySrc(src, "story");
  if (!shown) return <img src={MEDIA_PLACEHOLDER} alt={alt} className={className} />;
  if (type === "video") return <video ref={videoRef} {...videoProps} className={className} src={shown} />;
  return <img src={shown} alt={alt} className={className} />;
}
