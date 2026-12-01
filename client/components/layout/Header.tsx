'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@/components/auth/AuthProvider';
import { useCart } from '@/components/cart/CartProvider';
import { Spinner } from '@/components/ui/Spinner';
import {
  BagIcon,
  CartIcon,
  MenuIcon,
  SearchIcon,
  UserIcon,
} from '@/components/ui/icons';
import { site } from '@/config/site';
import { cn } from '@/lib/utils/cn';

/**
 * Mobile row (below md): [menu] [centred wordmark] [account, cart].
 * Desktop row (md+): the logo on the left, navigation after it.
 */
const rowClass =
  'page-shell grid h-[60px] grid-cols-[44px_1fr_88px] items-center gap-2 md:flex md:h-[76px] md:gap-4';
const focusClass =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
/** 44×44px minimum touch target for the header icon buttons on mobile. */
const iconButtonClass =
  'flex size-11 shrink-0 items-center justify-center rounded-full text-ink transition-colors hover:bg-canvas md:size-10';
/** Desktop-only icon button (search lives in the mobile menu panel below md). */
const iconButtonDesktopClass =
  'hidden size-10 shrink-0 items-center justify-center rounded-full text-ink transition-colors hover:bg-canvas md:flex';

export function Header() {
  const { user, loading, logout } = useAuth();
  const { itemCount } = useCart();
  const router = useRouter();
  const pathname = usePathname();
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [queryString, setQueryString] = useState('');
  const accountRef = useRef<HTMLDivElement>(null);

  // Query string after mount — active states need it, and useSearchParams would
  // force dynamic rendering of every page.
  useEffect(() => {
    void (async () => {
      await Promise.resolve();
      setQueryString(window.location.search);
    })();
  }, [pathname]);

  useEffect(() => {
    if (!accountOpen) {
      return;
    }
    const onPointerDown = (event: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(event.target as Node)) {
        setAccountOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAccountOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [accountOpen]);

  const onSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = search.trim();
    router.push(query ? `/products?search=${encodeURIComponent(query)}` : '/products');
    setSearchOpen(false);
    setMobileOpen(false);
  };

  const handleLogout = async () => {
    setAccountOpen(false);
    setMobileOpen(false);
    await logout();
    router.push('/');
  };

  const isActive = (href: string): boolean => {
    const [path, query] = href.split('?');
    if (path !== pathname) {
      return false;
    }
    return query ? queryString.includes(query) : true;
  };

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-surface">
      <div className={rowClass}>
        {/* Mobile: hamburger (menu below). */}
        <button
          type="button"
          className={cn(iconButtonClass, focusClass, 'md:hidden')}
          aria-expanded={mobileOpen}
          aria-controls="mobile-nav"
          aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
          onClick={() => setMobileOpen((open) => !open)}
        >
          <MenuIcon className="size-5 text-ink" />
        </button>

        {/* Mobile: centred wordmark on one line (never truncated). The brand mark
            is dropped below 360px so the full name still fits at 320px. */}
        <div className="flex min-w-0 justify-center md:hidden">
          <Link href="/" className={cn('flex min-h-11 min-w-0 items-center gap-2', focusClass)}>
            <span className="hidden size-7 shrink-0 items-center justify-center rounded-md bg-forest text-white min-[360px]:flex">
              <BagIcon className="size-4" />
            </span>
            <span className="whitespace-nowrap font-display text-[17px] font-bold leading-none tracking-[-0.02em] text-forest">
              {site.name}
            </span>
          </Link>
        </div>

        {/* Desktop (md+): brand mark + wordmark + tagline, on the left. */}
        <Link href="/" className={cn('hidden items-center gap-2.5 md:flex', focusClass)}>
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-forest text-white">
            <BagIcon className="size-4" />
          </span>
          <span className="flex flex-col leading-none">
            <span className="font-display text-[19px] font-bold tracking-[-0.02em] text-forest">
              {site.name}
            </span>
            <span className="mt-1.5 hidden text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted lg:block">
              {site.tagline}
            </span>
          </span>
        </Link>
        {/* Center (desktop): main navigation. */}
        <nav aria-label="Main" className="ml-6 hidden items-center gap-7 lg:flex">
          {site.nav.map((link) => {
            const active = isActive(link.href);
            return (
              <Link
                key={link.label}
                href={link.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative py-2 text-[12px] font-semibold uppercase tracking-[0.1em] transition-colors',
                  focusClass,
                  active ? 'text-brand' : 'text-ink hover:text-brand',
                )}
              >
                {link.label}
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute inset-x-0 -bottom-0.5 h-px origin-left bg-brand transition-transform duration-200',
                    active ? 'scale-x-100' : 'scale-x-0',
                  )}
                />
              </Link>
            );
          })}
        </nav>

        {/* Right: search, account, cart. */}
        <div className="ml-auto flex items-center gap-0 md:gap-1">
          <button
            type="button"
            className={cn(iconButtonDesktopClass, focusClass)}
            aria-expanded={searchOpen}
            aria-controls="header-search-panel"
            aria-label={searchOpen ? 'Close search' : 'Search products'}
            onClick={() => setSearchOpen((open) => !open)}
          >
            <SearchIcon className="size-5 text-ink" />
          </button>

          {loading ? (
            <span className="flex size-11 items-center justify-center">
              <Spinner className="size-5" label="Loading account" />
            </span>
          ) : user ? (
            <div ref={accountRef} className="relative">
              <button
                type="button"
                className={cn(iconButtonClass, focusClass)}
                aria-haspopup="menu"
                aria-expanded={accountOpen}
                aria-label="Account menu"
                onClick={() => setAccountOpen((open) => !open)}
              >
                <UserIcon className="size-5 text-ink" />
              </button>
              {accountOpen ? (
                <div
                  role="menu"
                  aria-label="Account"
                  className="absolute right-0 top-full z-50 mt-2 w-52 rounded-lg border border-line bg-surface p-1 shadow-lg"
                >
                  <Link
                    role="menuitem"
                    href="/account"
                    onClick={() => setAccountOpen(false)}
                    className={cn('block rounded-md px-3 py-2 text-sm text-ink hover:bg-canvas', focusClass)}
                  >
                    Profile
                  </Link>
                  <Link
                    role="menuitem"
                    href="/orders"
                    onClick={() => setAccountOpen(false)}
                    className={cn('block rounded-md px-3 py-2 text-sm text-ink hover:bg-canvas', focusClass)}
                  >
                    Orders
                  </Link>
                  {user.role === 'admin' ? (
                    <Link
                      role="menuitem"
                      href="/admin"
                      onClick={() => setAccountOpen(false)}
                      className={cn('block rounded-md px-3 py-2 text-sm text-ink hover:bg-canvas', focusClass)}
                    >
                      Admin dashboard
                    </Link>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleLogout()}
                    className={cn('block w-full rounded-md px-3 py-2 text-left text-sm text-danger hover:bg-canvas', focusClass)}
                  >
                    Log out
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <Link
              href="/login"
              aria-label="Sign in"
              className={cn(iconButtonClass, focusClass)}
            >
              <UserIcon className="size-5 text-ink" />
            </Link>
          )}

          <Link
            href="/cart"
            aria-label={itemCount > 0 ? `Cart, ${itemCount} items` : 'Cart'}
            className={cn(iconButtonClass, 'relative', focusClass)}
          >
            <CartIcon className="size-5 text-ink" />
            {itemCount > 0 ? (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-forest px-[3px] text-[10px] font-semibold leading-none text-white"
              >
                {itemCount > 99 ? '99+' : itemCount}
              </span>
            ) : null}
          </Link>
        </div>
      </div>

      {/* Desktop search panel (toggled by the search icon). */}
      <div
        id="header-search-panel"
        className={cn('border-t border-line bg-surface', searchOpen ? 'block' : 'hidden')}
      >
        <div className="page-shell py-4">
          <form role="search" onSubmit={onSearch}>
            <label htmlFor="header-search" className="sr-only">
              Search products
            </label>
            <input
              id="header-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search products…"
              className={cn(
                'h-11 w-full rounded-full border border-line bg-canvas px-5 text-sm text-ink placeholder:text-muted',
                focusClass,
              )}
            />
          </form>
        </div>
      </div>

      {/* Mobile menu: same links, search and account. Closed = max-h 0 +
          overflow hidden (unreachable by keyboard); open = scrollable so a
          short viewport never clips the last link. Links are py-3 → 44 px. */}
      <div
        className={cn(
          'border-t border-line bg-surface transition-[max-height,visibility] duration-200 ease-out md:hidden',
          mobileOpen ? 'visible max-h-[85vh] overflow-y-auto' : 'invisible max-h-0 overflow-hidden',
        )}
        id="mobile-nav"
      >
        <nav aria-label="Mobile navigation" className="flex flex-col gap-1 px-4 py-4">
          {/* Search lives here on mobile (the header icon is desktop-only). */}
          <form role="search" onSubmit={onSearch} className="mb-3">
            <label htmlFor="mobile-search" className="sr-only">
              Search products
            </label>
            <input
              id="mobile-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search products…"
              className={cn(
                'h-11 w-full rounded-full border border-line bg-canvas px-4 text-sm text-ink placeholder:text-muted',
                focusClass,
              )}
            />
          </form>

          {site.nav.map((link) => (
            <Link
              key={link.label}
              href={link.href}
              onClick={() => setMobileOpen(false)}
              aria-current={isActive(link.href) ? 'page' : undefined}
              className={cn(
                'rounded-md px-3 py-3 text-sm transition-colors hover:bg-canvas',
                focusClass,
                isActive(link.href) ? 'font-semibold text-brand' : 'text-ink',
              )}
            >
              {link.label}
            </Link>
          ))}

          <div className="mt-3 border-t border-line pt-3">
            {loading ? null : user ? (
              <>
                <Link
                  href="/account"
                  onClick={() => setMobileOpen(false)}
                  className={cn('block rounded-md px-3 py-3 text-sm text-ink hover:bg-canvas', focusClass)}
                >
                  My account
                </Link>
                <Link
                  href="/orders"
                  onClick={() => setMobileOpen(false)}
                  className={cn('block rounded-md px-3 py-3 text-sm text-ink hover:bg-canvas', focusClass)}
                >
                  Orders
                </Link>
                {user.role === 'admin' ? (
                  <Link
                    href="/admin"
                    onClick={() => setMobileOpen(false)}
                    className={cn('block rounded-md px-3 py-3 text-sm text-ink hover:bg-canvas', focusClass)}
                  >
                    Admin dashboard
                  </Link>
                ) : null}
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className={cn('block w-full rounded-md px-3 py-3 text-left text-sm text-danger hover:bg-canvas', focusClass)}
                >
                  Log out
                </button>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  onClick={() => setMobileOpen(false)}
                  className={cn('block rounded-md px-3 py-3 text-sm font-semibold text-ink hover:bg-canvas', focusClass)}
                >
                  Sign in
                </Link>
                <Link
                  href="/register"
                  onClick={() => setMobileOpen(false)}
                  className={cn('block rounded-md px-3 py-3 text-sm text-muted hover:bg-canvas hover:text-ink', focusClass)}
                >
                  Create account
                </Link>
              </>
            )}
          </div>
        </nav>
      </div>
    </header>
  );
}

