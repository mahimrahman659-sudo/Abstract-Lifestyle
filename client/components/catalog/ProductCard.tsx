import Link from 'next/link';
import { ProductImage } from '@/components/catalog/ProductImage';
import { ArrowRightIcon } from '@/components/ui/icons';
import { Price } from '@/components/ui/Price';
import type { ProductCard as ProductCardData } from '@/lib/types';

// Kept re-exported so every existing `import { ProductImage } from ProductCard`
// keeps working after the fallback logic moved into its own client module.
export { ProductImage } from '@/components/catalog/ProductImage';
export type { ProductImageProps } from '@/components/catalog/ProductImage';

const focusClass =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

export interface ProductCardProps {
  product: ProductCardData;
  /**
   * "New" badge flag (created within the last 14 days), decided by the caller
   * from a stable cutoff instead of reading the clock during render. The home
   * list uses the cached server cutoff; the catalog listing derives it once when
   * its data arrives — so rendering stays pure and nothing becomes dynamic.
   */
  isNew: boolean;
}

/**
 * Catalogue card.
 *
 * Navigation is deliberately reduced to **two** links with distinct roles:
 * 1. the photograph (its `alt` carries the full product name — this is the
 *    primary, large hit area), and
 * 2. the "View options" quick action, which still lands on the PDP so required
 *    variant selection is never bypassed.
 * The product name is rendered as plain heading text (visually limited to two
 * lines, full name kept in the DOM and in `title`), so it is no longer a third
 * link to the same destination.
 *
 * Both status badges share one flex row, so they can never overlap — on a frame
 * too narrow to hold them side by side the second one wraps to its own line.
 */
export function ProductCard({ product, isNew }: ProductCardProps) {
  const href = `/products/${product.slug}`;

  return (
    <article className="group flex h-full flex-col">
      <Link href={href} className={`block ${focusClass}`}>
        <div className="relative aspect-[4/5] w-full overflow-hidden bg-cream">
          <ProductImage
            src={product.image}
            name={product.name}
            fit="contain"
            hoverScale
            sizes="(max-width: 768px) 50vw, (max-width: 1280px) 33vw, 25vw"
          />
          <div className="absolute inset-x-2.5 top-2.5 flex flex-wrap items-start justify-between gap-1.5">
            {isNew ? (
              <span className="rounded-full bg-forest px-2.5 py-1 text-[10px] font-semibold uppercase leading-none tracking-[0.08em] text-white">
                New
              </span>
            ) : null}
            {!product.inStock ? (
              <span className="ml-auto rounded-full bg-ink/75 px-2.5 py-1 text-[10px] font-medium leading-none text-white">
                Out of stock
              </span>
            ) : null}
          </div>
        </div>
      </Link>

      <h3
        className="mt-3 line-clamp-2 text-[14px] font-medium leading-snug text-ink"
        title={product.name}
      >
        {product.name}
      </h3>

      {/* `mt-auto` pins price and action to the bottom of the card so rows stay
          aligned however long the name runs. */}
      <div className="mt-auto flex items-center justify-between gap-3 pt-2.5">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <p className="text-base font-semibold text-ink">
            {product.priceFrom === product.priceTo ? (
              <Price poisha={product.priceFrom} />
            ) : (
              <>
                From <Price poisha={product.priceFrom} />
              </>
            )}
          </p>
          {product.discountPercent > 0 && product.compareAtPrice !== null ? (
            <>
              <s aria-label="Original price" className="text-[12.5px] text-muted line-through">
                <Price poisha={product.compareAtPrice} />
              </s>
              <span className="rounded-[3px] bg-sage-light px-1.5 py-0.5 text-[10px] font-semibold leading-none text-forest">
                −{product.discountPercent}%
              </span>
            </>
          ) : null}
        </div>
        <Link
          href={href}
          aria-label="View options"
          className={`flex size-10 shrink-0 items-center justify-center rounded-full border border-line text-ink transition-colors duration-200 group-hover:border-forest group-hover:bg-forest group-hover:text-white ${focusClass}`}
        >
          <ArrowRightIcon className="size-4" />
        </Link>
      </div>
    </article>
  );
}
