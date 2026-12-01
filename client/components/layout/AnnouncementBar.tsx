import { site } from '@/config/site';

/**
 * Slim announcement strip above the header. One calm line: the first genuine
 * shopping benefit on mobile, the two verified benefits side by side from `sm`
 * up. No rotating messages, no competing columns, no invented offers.
 */
export function AnnouncementBar() {
  const [primary, secondary] = site.announcement;

  return (
    <div className="bg-forest text-white">
      <div className="page-shell flex h-8 items-center justify-center">
        <p className="flex items-center justify-center gap-2 text-center text-[11.5px] font-medium leading-none tracking-[0.01em] sm:text-[12.5px]">
          <span className="truncate">{primary}</span>
          <span aria-hidden="true" className="hidden shrink-0 text-white/40 sm:inline">
            ·
          </span>
          <span className="hidden shrink-0 sm:inline">{secondary}</span>
        </p>
      </div>
    </div>
  );
}
