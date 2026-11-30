import { ProductCard } from '@/components/catalog/ProductCard';
import { SectionHeading } from '@/components/home/SectionHeading';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { fetchNewArrivals, getNewBadgeCutoff } from '@/lib/api/server';
import { isCreatedAfter } from '@/lib/catalog/new-badge';
import { PRODUCT_GRID_CLASS, PRODUCT_GRID_ITEM_CLASS } from '@/lib/catalog/grid';
import { site } from '@/config/site';
import type { ListEnvelope, ProductCard as ProductCardData } from '@/lib/types';

/** Two balanced rows of four once the catalogue is stocked. */
const LIMIT = 8;

const head = () => ({
  id: 'new-arrivals-heading',
  title: site.sections.newArrivals.title,
  linkLabel: site.sections.newArrivals.linkLabel,
  href: site.sections.newArrivals.href,
});

async function loadArrivals(): Promise<ListEnvelope<ProductCardData> | null> {
  try {
    return await fetchNewArrivals(LIMIT);
  } catch {
    return null;
  }
}

export async function NewArrivals() {
  const data = await loadArrivals();
  // Cached snapshot of "now"; read once per render so every card agrees.
  const newCutoff = await getNewBadgeCutoff();

  return (
    <div className="page-shell">
      <section aria-labelledby="new-arrivals-heading">
        <SectionHeading {...head()} />
        {data === null ? (
          <ErrorState
            title="Could not load new arrivals"
            description="Please refresh the page in a moment."
          />
        ) : data.items.length === 0 ? (
          <EmptyState
            title="No products yet"
            description="New products will appear here as soon as the catalog is stocked."
          />
        ) : (
          <ul className={PRODUCT_GRID_CLASS}>
            {data.items.map((product) => (
              <li key={product.id} className={PRODUCT_GRID_ITEM_CLASS}>
                <ProductCard
                  product={product}
                  isNew={isCreatedAfter(product.createdAt, newCutoff)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function NewArrivalsSkeleton() {
  return (
    <div className="page-shell" aria-hidden="true">
      <section>
        <div className="mb-6 flex items-end justify-between gap-4">
          <Skeleton className="h-8 w-44" />
          <Skeleton className="h-4 w-32" />
        </div>
        <ul className={PRODUCT_GRID_CLASS}>
          {Array.from({ length: LIMIT }).map((_, index) => (
            <li key={index} className={PRODUCT_GRID_ITEM_CLASS}>
              <div className="flex flex-col">
                <Skeleton className="aspect-[4/5] w-full rounded-md" />
                <Skeleton className="mt-3 h-3.5 w-3/4" />
                <Skeleton className="mt-2 h-4 w-16" />
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
