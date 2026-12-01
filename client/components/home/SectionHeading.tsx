import Link from 'next/link';
import { ArrowRightIcon } from '@/components/ui/icons';

const focusClass =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/** Section heading with an optional right-aligned "View all" link. */
export function SectionHeading({
  title,
  linkLabel,
  href,
  id,
}: {
  title: string;
  linkLabel: string;
  href: string;
  id: string;
}) {
  return (
    <div className="mb-6 flex items-end justify-between gap-4">
      <h2
        id={id}
        className="font-display text-[clamp(1.5rem,2vw,2rem)] font-semibold leading-tight tracking-[-0.02em] text-forest"
      >
        {title}
      </h2>
      <Link
        href={href}
        className={`group inline-flex shrink-0 items-center gap-1.5 py-1.5 text-[13px] font-semibold text-forest transition-colors hover:text-brand ${focusClass}`}
      >
        {linkLabel}
        <ArrowRightIcon className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
      </Link>
    </div>
  );
}
