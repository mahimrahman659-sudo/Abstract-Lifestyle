import Link from 'next/link';
import { SectionHeading } from '@/components/home/SectionHeading';
import { ManagedImage } from '@/components/ui/ManagedImage';
import { BagIcon, PantsIcon, ShirtIcon, TagIcon } from '@/components/ui/icons';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { fetchCategoryProductImages, fetchCategoryTree } from '@/lib/api/server';
import type { CategoryTreeItem } from '@/lib/types';
import { site } from '@/config/site';

const focusClass =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/** Homepage scope: bound the section without hardcoding category ids or count. */
const MAX_CATEGORIES = 12;

/** Outline icon per category family (used only when no photograph exists). */
const categoryIcon = (category: CategoryTreeItem) => {
  const key = `${category.name} ${category.slug}`.toLowerCase();
  if (key.includes('pant')) {
    return PantsIcon;
  }
  if (key.includes('shirt') || key.includes('hoodie') || key.includes('clothing') || key.includes('tee')) {
    return ShirtIcon;
  }
  if (key.includes('bag') || key.includes('lifestyle')) {
    return BagIcon;
  }
  return TagIcon;
};

/** Roots first, then subcategories, bounded for the homepage. */
const flattenCategories = (tree: CategoryTreeItem[]): CategoryTreeItem[] =>
  [...tree, ...tree.flatMap((root) => root.children)].slice(0, MAX_CATEGORIES);

/**
 * Thumbnail resolution: the category's own image, then a photograph of a real
 * product inside that category (or inside one of its subcategories), then
 * nothing — the caller renders the icon tile.
 */
const previewImage = (
  node: CategoryTreeItem,
  productImages: Record<string, string>,
): string | undefined => {
  if (node.image) {
    return node.image;
  }
  const own = productImages[node.slug];
  if (own) {
    return own;
  }
  for (const child of node.children) {
    const inherited = previewImage(child, productImages);
    if (inherited) {
      return inherited;
    }
  }
  return undefined;
};

export async function ShopByCategory() {
  let categories: CategoryTreeItem[];
  let productImages: Record<string, string>;
  try {
    const [tree, images] = await Promise.all([fetchCategoryTree(), fetchCategoryProductImages()]);
    categories = flattenCategories(tree);
    productImages = images;
  } catch {
    return (
      <div className="page-shell">
        <section aria-labelledby="shop-by-category-heading">
          <SectionHeading {...head()} />
          <ErrorState
            title="Could not load categories"
            description="Please refresh the page in a moment."
          />
        </section>
      </div>
    );
  }

  return (
    <div className="page-shell">
      <section aria-labelledby="shop-by-category-heading">
        <SectionHeading {...head()} />
        {categories.length === 0 ? (
          <EmptyState
            title="No categories yet"
            description="Collections will appear here once the catalog is set up."
          />
        ) : (
          <ul className="rail-scroll -mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-3 sm:-mx-8 sm:px-8 lg:mx-0 lg:grid lg:grid-cols-7 lg:gap-6 lg:overflow-visible lg:px-0 lg:pb-0">
            {categories.map((category) => {
              const Icon = categoryIcon(category);
              const image = previewImage(category, productImages);
              return (
                <li
                  key={category.id}
                  className="w-[80px] shrink-0 snap-start lg:w-auto"
                >
                  <Link
                    href={`/products?category=${category.slug}`}
                    className={`group flex flex-col items-center gap-2.5 ${focusClass}`}
                  >
                    <span className="relative block size-[76px] overflow-hidden rounded-full border border-line bg-sage-light transition-colors duration-200 group-hover:border-sage lg:size-[112px]">
                      <ManagedImage
                        src={image}
                        alt=""
                        sizes="(max-width: 1024px) 76px, 112px"
                        className="object-cover transition-transform duration-200 ease-out group-hover:scale-105"
                        fallback={
                          <span className="flex size-full items-center justify-center text-brand transition-transform duration-200 ease-out group-hover:scale-105">
                            <Icon className="size-6 lg:size-7" />
                          </span>
                        }
                      />
                    </span>
                    <span className="w-full text-center text-[12.5px] font-medium leading-tight text-ink transition-colors duration-200 group-hover:text-brand lg:text-[13.5px]">
                      {category.name}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

const head = () => ({
  id: 'shop-by-category-heading',
  title: site.sections.categories.title,
  linkLabel: site.sections.categories.linkLabel,
  href: site.sections.categories.href,
});

export function ShopByCategorySkeleton() {
  return (
    <div className="page-shell" aria-hidden="true">
      <section>
        <div className="mb-6 flex items-end justify-between gap-4">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-4 w-32" />
        </div>
        <ul className="-mx-4 flex gap-4 overflow-hidden px-4 sm:-mx-8 sm:px-8 lg:mx-0 lg:grid lg:grid-cols-7 lg:gap-6 lg:px-0">
          {Array.from({ length: 7 }).map((_, index) => (
            <li key={index} className="flex w-[80px] shrink-0 flex-col items-center gap-2.5 lg:w-auto">
              <Skeleton className="size-[76px] rounded-full lg:size-[112px]" />
              <Skeleton className="h-3 w-14" />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
