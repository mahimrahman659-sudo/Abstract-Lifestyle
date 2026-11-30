import Link from 'next/link';
import { BrandPanel } from '@/components/ui/BrandPanel';
import { ManagedImage } from '@/components/ui/ManagedImage';
import { hasPublicImage } from '@/components/home/local-image';
import { ArrowRightIcon } from '@/components/ui/icons';
import { site } from '@/config/site';
import type { AdminImageAsset } from '@/lib/types';

const focusClass =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/** Fallback panel for a missing or failed hero photograph. */
const heroFallback = (
  <BrandPanel label="Abstract Lifestyle new collection" caption="New Collection" />
);

/**
 * Editorial split hero: a compact copy column (≈42%) beside the campaign
 * photograph (≈58%). The photograph leads on mobile so the primary call to
 * action stays inside the first viewport. Image resolution order:
 * admin-managed `hero` slot → legacy /public/hero.jpg → brand panel.
 * No trust indicators live here — they are consolidated in the trust section.
 */
export function Hero({ heroImage }: { heroImage?: AdminImageAsset | null }) {
  const heroSrc = heroImage?.url ?? (hasPublicImage('hero.jpg') ? '/hero.jpg' : null);

  return (
    <section className="w-full bg-cream">
      <div className="page-shell grid items-center gap-8 py-8 lg:grid-cols-[42fr_58fr] lg:gap-12 lg:py-10">
        <div className="order-2 flex flex-col lg:order-1">
          <p className="text-[11px] font-semibold uppercase leading-none tracking-[0.24em] text-brand">
            {site.hero.eyebrow}
          </p>

          <h1 className="mt-5 font-display text-[clamp(2.25rem,5vw,4.25rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-forest">
            {site.hero.title}
          </h1>

          <p className="mt-5 max-w-md text-[15px] leading-relaxed text-muted sm:text-base">
            {site.hero.subtitle}
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-x-7 gap-y-4">
            <Link
              href={site.hero.primaryCta.href}
              className={`group inline-flex h-12 items-center gap-2 rounded-full bg-forest px-7 text-[13.5px] font-semibold tracking-[0.01em] text-white transition-colors duration-200 hover:bg-brand-dark ${focusClass}`}
            >
              {site.hero.primaryCta.label}
              <ArrowRightIcon className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" />
            </Link>
            <Link
              href={site.hero.secondaryCta.href}
              className={`inline-flex h-12 items-center text-[13.5px] font-semibold text-forest ${focusClass}`}
            >
              <span className="link-underline">{site.hero.secondaryCta.label}</span>
            </Link>
          </div>
        </div>

        {/* Campaign photograph — priority LCP image. The source is a wide
            panorama, so the frame stays close to its proportions (and is
            capped below `lg`) to avoid upscaling; `sizes` asks for the width
            object-cover actually needs. ManagedImage swaps in the brand panel
            if the asset is missing or the request fails — same box, no shift. */}
        <div className="relative order-1 aspect-[3/2] max-h-[420px] w-full overflow-hidden bg-cream-deep lg:order-2 lg:aspect-auto lg:h-[clamp(400px,34vw,460px)] lg:max-h-none">
          <ManagedImage
            src={heroSrc}
            alt="Model wearing pieces from the new Abstract Lifestyle collection"
            sizes="(max-width: 479px) 900px, (max-width: 1023px) 1300px, 1400px"
            priority
            className="object-cover object-center"
            fallback={heroFallback}
          />
        </div>
      </div>
    </section>
  );
}
