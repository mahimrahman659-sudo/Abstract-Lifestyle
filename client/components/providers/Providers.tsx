'use client';

import type { ReactNode } from 'react';
import { AuthProvider } from '@/components/auth/AuthProvider';
import { CartProvider } from '@/components/cart/CartProvider';
import { CheckoutDraftGuard } from '@/components/checkout/CheckoutDraftGuard';
import { ConsentManager } from '@/components/providers/ConsentManager';
import { ActivityTracker } from '@/components/providers/ActivityTracker';
import { PresenceHeartbeat } from '@/components/tracking/PresenceHeartbeat';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <CartProvider>
        <CheckoutDraftGuard />
        {/* Consent first: the tracker stays inert until a grant exists. */}
        <ConsentManager />
        <ActivityTracker />
        <PresenceHeartbeat />
        {children}
      </CartProvider>
    </AuthProvider>
  );
}
