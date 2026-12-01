import Link from 'next/link';
import { ImageGlyph, ManagedImage } from '@/components/ui/ManagedImage';
import { ArrowRightIcon } from '@/components/ui/icons';
import { site } from '@/config/site';
import { cn } from '@/lib/utils/cn';
import type { AdminImageAsset } from '@/lib/types';

const focusClass =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/** Neutral panel shown if a configured campaign photograph fails to load. */
const campaignFallback = (
  <span
    aria-hidden="true"
    className="absolute inset-0 flex items-center justify-center bg-sage-light text-brand"
  >
    <ImageGlyph className="size-8" />
  </span>
);

/**
 * Editorial campaign block: a wide, warm-cream band.
 *
 * Image resolution comes from the admin-managed `promo-1` site-image slot:
 * - configured  → two-column composition, text beside the photograph;
 * - not configured → the centred, text-led composition;
 * - configured but failing → the same image box, filled with a neutral panel,
 *   so the layout never collapses and no broken-image icon appears.
 *
 * Nothing about suitability is inferred — the owner decides what belongs in the
 * slot (see HOMEPAGE_PREMIUM_REDESIGN_FINAL_REFINEMENT_REPORT.md for the exact
 * admin action required for the current assets).
 */
export function EditorialCampaign({ image }: { image?: AdminImageAsset | null }) {
  const src = image?.url ?? null;

  return (
    <section aria-labelledby="editorial-heading" className="w-full bg-cream">
      {/* Padding is chosen (not overridden) so `lg:py-16` and `lg:py-12`
          never compete in the cascade — the image row must stay 260 px. */}
      <div className={cn('page-shell py-14', src ? 'lg:py-12' : 'lg:py-16')}>
        <div className={cn('grid items-center gap-8', src && 'lg:grid-cols-[1.05fr_1fr] lg:gap-14')}>
          <div className={cn('flex flex-col', !src && 'items-center text-center')}>
            <p className="text-[11px] font-semibold uppercase leading-none tracking-[0.24em] text-brand">
              {site.editorial.eyebrow}
            </p>
            <h2
              id="editorial-heading"
              className="mt-5 max-w-2xl font-display text-[clamp(1.75rem,3vw,2.5rem)] font-semibold leading-[1.15] tracking-[-0.025em] text-forest"
            >
              {site.editorial.title}
            </h2>
            <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-muted">
              {site.editorial.text}
            </p>
            <Link
              href={site.editorial.cta.href}
              className={`group mt-8 inline-flex h-12 items-center gap-2 rounded-full bg-forest px-7 text-[13.5px] font-semibold text-white transition-colors duration-200 hover:bg-brand-dark ${focusClass}`}
            >
              {site.editorial.cta.label}
              <ArrowRightIcon className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" />
            </Link>
          </div>

          {src ? (
            <div className="relative aspect-[16/9] w-full overflow-hidden bg-cream-deep lg:aspect-auto lg:h-[260px]">
              <ManagedImage
                src={src}
                alt=""
                sizes="(max-width: 1023px) 100vw, 560px"
                className="object-cover object-center"
                fallback={campaignFallback}
              />
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
