import { Suspense } from 'react';
import { EditorialCampaign } from '@/components/home/EditorialCampaign';
import { Hero } from '@/components/home/Hero';
import {
  NewArrivals,
  NewArrivalsSkeleton,
} from '@/components/home/NewArrivals';
import {
  ShopByCategory,
  ShopByCategorySkeleton,
} from '@/components/home/ShopByCategory';
import { TrustSection } from '@/components/home/TrustSection';
import { fetchSiteImages } from '@/lib/api/server';

/**
 * Home page. Static sections (hero, editorial campaign, trust) render
 * immediately; data sections stream behind Suspense with matching skeletons
 * and handle error/empty states themselves, so an empty catalog still yields a
 * full page. Order: hero → categories → new arrivals → campaign → trust.
 */
export default async function HomePage() {
  // Admin-managed marketing images (cached, never throws — a missing slot falls
  // back to the legacy /public image and then to the brand panel).
  const siteImages = await fetchSiteImages();

  return (
    <div>
      <Hero heroImage={siteImages.hero ?? null} />
      <div className="flex flex-col gap-10 py-10 lg:gap-14 lg:py-16">
        <Suspense fallback={<ShopByCategorySkeleton />}>
          <ShopByCategory />
        </Suspense>
        <Suspense fallback={<NewArrivalsSkeleton />}>
          <NewArrivals />
        </Suspense>
        <EditorialCampaign image={siteImages['promo-1'] ?? null} />
        <TrustSection />
      </div>
    </div>
  );
}
