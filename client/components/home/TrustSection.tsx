import Link from 'next/link';
import { trustIcons } from '@/components/home/trust-icons';
import { ArrowRightIcon } from '@/components/ui/icons';
import { site } from '@/config/site';

const focusClass =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/**
 * Consolidated trust + support section: the four verified store promises on a
 * soft neutral band, with the single support call to action beneath them. This
 * is the only place on the homepage where the trust copy appears.
 */
export function TrustSection() {
  return (
    <section aria-labelledby="trust-strip-heading" className="w-full bg-canvas">
      <div className="page-shell py-10 lg:py-12">
        <h2
          id="trust-strip-heading"
          className="text-center text-[11px] font-semibold uppercase tracking-[0.2em] text-muted"
        >
          {site.trustStrip.title}
        </h2>

        <ul className="mt-7 grid grid-cols-2 gap-x-6 gap-y-7 sm:grid-cols-4 sm:gap-x-8">
          {site.trust.map((item) => {
            const Icon = trustIcons[item.icon];
            return (
              <li key={item.title} className="flex flex-col items-center text-center">
                <span className="flex size-11 items-center justify-center rounded-full bg-sage-light text-forest">
                  <Icon className="size-5" />
                </span>
                <p className="mt-3 text-[14px] font-semibold text-ink">{item.title}</p>
                <p className="mt-1.5 max-w-[15rem] text-[13px] leading-relaxed text-muted">
                  {item.text}
                </p>
              </li>
            );
          })}
        </ul>

        <div className="mt-8 flex flex-col items-center gap-5 border-t border-line pt-7 text-center sm:flex-row sm:justify-between sm:text-left">
          <div>
            <p className="font-display text-[19px] font-semibold tracking-[-0.02em] text-forest">
              {site.support.title}
            </p>
            <p className="mt-1.5 text-[14px] leading-relaxed text-muted">
              {site.support.text}
            </p>
          </div>
          <Link
            href={site.support.cta.href}
            className={`group inline-flex h-11 shrink-0 items-center gap-2 rounded-full border border-forest px-6 text-[13.5px] font-semibold text-forest transition-colors duration-200 hover:bg-forest hover:text-white ${focusClass}`}
          >
            {site.support.cta.label}
            <ArrowRightIcon className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
