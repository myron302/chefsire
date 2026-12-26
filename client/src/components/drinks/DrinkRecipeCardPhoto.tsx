import React, { useEffect, useState } from 'react';

type DrinkRecipeCardPhotoProps = {
  /** The recipe's own photo. A member's photo, once there is one, is passed here and wins. */
  src?: string | null;
  /** Shown when the recipe has no photo, or its photo fails to load: usually the category image. */
  fallbackSrc?: string | null;
  alt: string;
  className?: string;
};

/**
 * The photo at the top of a drink recipe card.
 *
 * Every photo sits in the same 4:3 frame and is cropped to fill it, so a
 * studio shot and a member's phone photo line up in the same grid. If the
 * recipe has no photo, or it fails to load, the fallback is used; if that
 * fails too, the frame is left out and the card reads as before.
 */
export default function DrinkRecipeCardPhoto({ src, fallbackSrc, alt, className = '' }: DrinkRecipeCardPhotoProps) {
  const candidates = [src, fallbackSrc].filter((value): value is string => typeof value === 'string' && value.trim() !== '');
  const [index, setIndex] = useState(0);

  // A different recipe in the same card slot (filtering, sorting) starts again from its own photo.
  const key = candidates.join('|');
  useEffect(() => {
    setIndex(0);
  }, [key]);

  const current = candidates[index];
  if (!current) return null;

  return (
    <div className={`relative w-full aspect-[4/3] overflow-hidden bg-gray-100 ${className}`}>
      <img
        src={current}
        alt={alt}
        loading="lazy"
        decoding="async"
        className="absolute inset-0 h-full w-full object-cover"
        onError={() => setIndex((i) => i + 1)}
      />
    </div>
  );
}
