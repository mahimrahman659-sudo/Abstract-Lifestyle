'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/components/auth/AuthProvider';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/Notice';
import { acceptTrackingConsent, rejectTrackingConsent, syncTrackingConsent } from '@/lib/consent/consent-actions';
import {
  readConsent,
  subscribeConsent,
  type ConsentState,
} from '@/lib/consent/tracking-consent';
import { resolveTrackingAvailability } from '@/lib/tracking/availability';

/**
 * First-visit consent banner + cross-tab preference synchronization
 * (Phase 3A Task C, corrected for F-1/F-7).
 *
 * Default-deny: while undecided NOTHING is tracked (the ActivityTracker
 * stays inert). Accept and Reject are rendered with the SAME variant, size and
 * weight so neither choice is visually favoured, both are keyboard-reachable
 * and there is no preselection or dark pattern; shopping works identically
 * either way. The banner disappears the moment a decision is stored — same
 * tab (custom event) and other tabs (storage event).
 *
 * F-7: the banner is only offered when tracking is actually AVAILABLE
 * (client flag on AND server flag on, resolved once per page load). While
 * pending or unavailable nothing is rendered — no prompt, no sync requests,
 * no identifiers. Availability failing to resolve means "disabled".
 */
export function ConsentManager() {
  const { user, loading } = useAuth();
  const [consent, setConsent] = useState<ConsentState | null>(null);
  const [pending, setPending] = useState(false);
  const [syncError, setSyncError] = useState(false);
  // null = availability not yet resolved; fail-safe render is "unavailable".
  const [available, setAvailable] = useState<boolean | null>(null);
  const syncCheckedRef = useRef(false);

  useEffect(() => {
    const unsubscribe = subscribeConsent(() => {
      const current = readConsent()?.state ?? null;
      setConsent(current);
      if (current === null) {
        setSyncError(false);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    let cancelled = false;
    void resolveTrackingAvailability().then((ok) => {
      if (!cancelled) {
        setAvailable(ok);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Repair a previously FAILED server sync once per mount — but only from the
  // consent state that exists at mount time. A reactive (consent-transition)
  // sync would race an accept that is still in flight in THIS tab or another
  // tab and re-post an identical grant (observed as up to 3 POSTs for one
  // cross-tab accept). Failures are still repaired: on the next page load the
  // record is unsynced, and the inline error notice offers "Try again".
  useEffect(() => {
    if (available !== true || loading || syncCheckedRef.current) {
      return;
    }
    syncCheckedRef.current = true;
    const stored = readConsent();
    if (stored && !stored.synced) {
      void syncTrackingConsent({ userId: user?.id }).then((result) => {
        setSyncError(!result.ok);
      });
    }
  }, [available, loading, user?.id]);

  const decide = async (state: 'granted' | 'denied'): Promise<void> => {
    setPending(true);
    setSyncError(false);
    const result =
      state === 'granted'
        ? await acceptTrackingConsent()
        : await rejectTrackingConsent({ userId: user?.id });
    setPending(false);
    if (!result.ok) {
      setSyncError(true);
    }
    setConsent(result.state);
  };

  // F-7: never prompt while availability is pending or tracking is off.
  if (available !== true) {
    return null;
  }

  if (consent !== null) {
    // A decision exists (granted or denied): no banner. Sync failures show a
    // compact inline notice so the user knows to retry.
    return syncError ? (
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-4 pb-4">
        <Notice tone="error" className="pointer-events-auto max-w-xl shadow-lg">
          Your privacy choice could not be saved on the server.{' '}
          <button
            type="button"
            className="underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            onClick={() => void decide(consent)}
          >
            Try again
          </button>
        </Notice>
      </div>
    ) : null;
  }

  return (
    <div
      role="region"
      aria-label="Privacy preferences"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface/95 px-4 py-4 backdrop-blur"
    >
      <div className="mx-auto flex max-w-4xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-sm text-muted">
          <p className="font-medium text-ink">Optional analytics</p>
          <p>
            We&apos;d like to use optional analytics to understand how you use our store and
            improve your shopping experience. Shopping, accounts and checkout work the same
            whether you accept or reject.{' '}
            <Link href="/privacy" className="text-brand hover:underline">
              Privacy policy
            </Link>{' '}
            ·{' '}
            <Link href="/privacy/preferences" className="text-brand hover:underline">
              Change anytime
            </Link>
          </p>
        </div>
        <div className="flex shrink-0 gap-3">
          {/* Equal choice: identical variant, size and weight for both options. */}
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => void decide('granted')}
          >
            Accept optional analytics
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => void decide('denied')}
          >
            Reject optional analytics
          </Button>
        </div>
      </div>
    </div>
  );
}
