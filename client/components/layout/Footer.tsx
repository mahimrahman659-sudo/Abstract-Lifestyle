import Link from 'next/link';
import { CopyrightYear } from '@/components/layout/CopyrightYear';
import { BagIcon, FacebookIcon, InstagramIcon, XIcon } from '@/components/ui/icons';
import { site } from '@/config/site';

const socialIcons = {
  Facebook: FacebookIcon,
  Instagram: InstagramIcon,
  X: XIcon,
} as const;

const focusClass =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sage';

/**
 * Brand footer on deep forest green: brand block plus Shop / Collections /
 * Customer Service / Company / Payment columns. All copy comes from
 * `config/site.ts`; every link targets an existing route. The privacy and
 * consent-preference entry points stay reachable from the bottom bar.
 */
export function Footer() {
  return (
    <footer className="bg-forest text-white">
      <div className="page-shell grid grid-cols-2 gap-x-8 gap-y-10 py-14 md:grid-cols-3 md:gap-x-10 lg:grid-cols-7 lg:py-16">
        {/* Brand block */}
        <div className="col-span-2 md:col-span-3 lg:col-span-2">
          <Link href="/" className={`inline-flex min-h-11 items-center gap-2.5 ${focusClass}`}>
            <span className="flex size-8 items-center justify-center rounded-md bg-white text-forest">
              <BagIcon className="size-4" />
            </span>
            <span className="font-display text-[19px] font-bold tracking-[-0.02em] text-white">
              {site.name}
            </span>
          </Link>
          <p className="mt-3 max-w-xs text-[13.5px] leading-relaxed text-white/60">
            {site.footer.description}
          </p>
          {site.contact.email ? (
            <a
              href={`mailto:${site.contact.email}`}
              className={`mt-4 inline-block text-[13.5px] text-white/70 underline-offset-4 hover:text-white hover:underline ${focusClass}`}
            >
              {site.contact.email}
            </a>
          ) : null}
          {site.socials.length > 0 ? (
            <ul className="mt-5 flex items-center gap-2.5">
              {site.socials.map((social) => {
                const Icon = socialIcons[social.label];
                return (
                  <li key={social.label}>
                    <a
                      href={social.href}
                      aria-label={social.label}
                      className={`flex size-9 items-center justify-center rounded-full border border-white/20 text-white/70 transition-colors hover:border-white/50 hover:text-white ${focusClass}`}
                    >
                      <Icon className="size-4" />
                    </a>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>

        {/* Link columns — two per row on phones so the footer stays short. */}
        {site.footer.columns.map((column) => (
          <nav key={column.title} aria-label={column.title}>
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-sage">
              {column.title}
            </h2>
            <ul className="mt-4 space-y-1">
              {column.links.map((link) => (
                <li key={link.label}>
                  <Link
                    href={link.href}
                    className={`inline-flex min-h-11 items-center text-[13.5px] leading-6 text-white/70 transition-colors hover:text-white md:inline md:min-h-0 ${focusClass}`}
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}

        {/* Payment — text only, only methods that are actually enabled. */}
        <div>
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-sage">
            Payment
          </h2>
          <p className="mt-4 text-[13.5px] leading-6 text-white/70">{site.footer.payment}</p>
        </div>
      </div>

      {/* Resolution: the premium bottom bar already carries exactly one
          "Privacy preferences" link (Phase C's intent), plus the legal links —
          so the Phase C variant of this block is redundant and is dropped to
          avoid duplicate footer links. Design and contact block above are
          untouched. */}
      <div className="border-t border-white/10">
        <div className="page-shell flex flex-col gap-3 py-5 text-[12.5px] text-white/55 sm:flex-row sm:items-center sm:justify-between">
          <p>
            © <CopyrightYear /> {site.name}. All rights reserved.
          </p>
          <ul className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <li>
              <Link
                href="/privacy"
                className={`inline-flex min-h-6 items-center transition-colors hover:text-white ${focusClass}`}
              >
                Privacy policy
              </Link>
            </li>
            <li>
              <Link
                href="/privacy/preferences"
                className={`inline-flex min-h-6 items-center transition-colors hover:text-white ${focusClass}`}
              >
                Privacy preferences
              </Link>
            </li>
            <li>
              <Link
                href="/shipping-returns"
                className={`inline-flex min-h-6 items-center transition-colors hover:text-white ${focusClass}`}
              >
                Shipping &amp; returns
              </Link>
            </li>
          </ul>
        </div>
      </div>
    </footer>
  );
}
