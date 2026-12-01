'use client';

import { ImageGlyph, ManagedImage } from '@/components/ui/ManagedImage';

export interface ProductImageProps {
  src: string | null;
  name: string;
  /** Extra classes for the img (e.g. padding). */
  className?: string;
  /**
   * How the photograph fills the frame.
   * - `cover` (default) — fills the frame, cropping the overflow. Used where the
   *   frame must read as a solid block (thumbnails, admin previews).
   * - `contain` — shows the **whole** source without cropping or distortion.
   *   Used by the storefront card so a square studio shot is never trimmed at
   *   the sides; the frame background matches the studio backdrop, so the
   *   letterbox reads as continuous surface rather than a gap.
   */
  fit?: 'cover' | 'contain';
  sizes?: string;
  /**
   * Soft zoom on group hover. Applied to the loaded photograph only — never to
   * the fallback placeholder.
   */
  hoverScale?: boolean;
  /**
   * Optional caption shown inside the placeholder (and used as its accessible
   * label), e.g. the admin uploader's "Image missing - remove or re-upload".
   * Omit for the neutral storefront placeholder.
   */
  placeholderText?: string;
}

/** Neutral placeholder shown when a product has no (working) image. */
function ImagePlaceholder({ name, className, text }: { name: string; className: string; text?: string }) {
  return (
    <div
      className={`flex h-full w-full flex-col items-center justify-center gap-2 bg-cream text-muted ${className}`}
      role="img"
      aria-label={text ?? `No image available for ${name}`}
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-sage-light text-brand">
        <ImageGlyph className="size-5" />
      </span>
      {text ? (
        <span className="px-3 text-center text-[10.5px] font-medium leading-tight text-muted">
          {text}
        </span>
      ) : null}
    </div>
  );
}

/** Literal class names so Tailwind can see both utilities in source. */
const FIT_CLASS: Record<NonNullable<ProductImageProps['fit']>, string> = {
  cover: 'object-cover',
  contain: 'object-contain',
};

/**
 * Product image with a graceful fallback: a missing `src` **or** a failed load
 * (deleted/broken remote asset, failed optimizer request) renders the same
 * neutral placeholder inside the same sized box, so there is no broken-image
 * icon, no retry loop and no layout shift.
 *
 * The failure path itself lives in the shared `ManagedImage` primitive, which
 * is also used by the hero, category thumbnails and the editorial campaign —
 * every storefront photograph now degrades the same way.
 */
export function ProductImage({
  src,
  name,
  className = '',
  fit = 'cover',
  sizes,
  hoverScale,
  placeholderText,
}: ProductImageProps) {
  return (
    <ManagedImage
      src={src}
      alt={name}
      sizes={sizes ?? '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw'}
      className={`${FIT_CLASS[fit]} ${className}`}
      hoverScale={hoverScale}
      fallback={<ImagePlaceholder name={name} className={className} text={placeholderText} />}
    />
  );
}
