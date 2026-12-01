'use client';

import Image from 'next/image';
import { useState, type ReactNode } from 'react';

export interface ManagedImageProps {
  /**
   * Asset URL. `null`/`undefined` renders the fallback immediately, so a slot
   * that has never been configured never produces a broken image.
   */
  src: string | null | undefined;
  alt: string;
  /** Required by `next/image` with `fill` — keeps the request width honest. */
  sizes: string;
  /**
   * Rendered in place of the photograph when the asset is missing **or** the
   * request fails. Callers size the surrounding box, so swapping to the
   * fallback cannot collapse the layout or shift neighbouring content.
   */
  fallback: ReactNode;
  /** Extra classes for the `<img>` (object-fit, …). */
  className?: string;
  /** Eager, preloaded load — use for the LCP/hero image only. */
  priority?: boolean;
  /**
   * Soft zoom on group hover. Applied to the `<img>` **only** — a fallback
   * panel is static and must never animate as if it were a photograph.
   */
  hoverScale?: boolean;
}

/**
 * Single client-side image with a graceful failure path.
 *
 * - missing URL → fallback (no request is made);
 * - failed request → fallback, and the `<img>` is removed from the tree, so a
 *   failed asset is never retried in a loop;
 * - the surrounding box is owned by the caller → no layout collapse, no CLS.
 *
 * Shared by the hero, category thumbnails, the editorial campaign block and
 * `ProductImage`, so every storefront photograph fails the same way.
 */
export function ManagedImage({
  src,
  alt,
  sizes,
  fallback,
  className,
  priority,
  hoverScale,
}: ManagedImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!src || failedSrc === src) {
    return <>{fallback}</>;
  }

  return (
    <Image
      src={src}
      alt={alt}
      fill
      sizes={sizes}
      priority={priority}
      className={[
        className,
        hoverScale ? 'transition-transform duration-200 ease-out group-hover:scale-[1.03]' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onError={() => setFailedSrc(src)}
    />
  );
}

/**
 * Shared "no photograph" glyph. Used by every neutral image fallback so the
 * storefront degrades with one consistent mark instead of a broken-image icon.
 */
export function ImageGlyph({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="m5 17 4-4 3 3 3-3 4 4" />
    </svg>
  );
}
