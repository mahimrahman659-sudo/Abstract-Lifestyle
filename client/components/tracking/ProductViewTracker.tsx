'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { trackEvent } from '@/components/providers/ActivityTracker';

/**
 * Emits an approved `product.view` once per product-page mount (Phase 3A
 * Task E). Duplicate suppression (React strict mode, remounts, refreshes)
 * happens centrally in the tracker; payload is id + path only.
 */
export function ProductViewTracker({ productId }: { productId: string }) {
  const pathname = usePathname();
  useEffect(() => {
    trackEvent({ type: 'product.view', productId, path: pathname });
  }, [productId, pathname]);
  return null;
}
