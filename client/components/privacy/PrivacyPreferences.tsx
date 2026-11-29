'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/auth/AuthProvider';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/Notice';
import { Spinner } from '@/components/ui/Spinner';
import { acceptTrackingConsent, rejectTrackingConsent } from '@/lib/consent/consent-actions';
import {
  CONSENT_VERSION,
  readConsent,
  subscribeConsent,
  type ConsentState,
} from '@/lib/consent/tracking-consent';
import { resolveTrackingAvailability } from '@/lib/tracking/availability';

/**
 * `/privacy/preferences` — accessible consent management (Phase 3A Task C).
 * Shows the current decision and offers equally prominent Accept/Reject
 * controls (keyboard reachable, no preselection, no dark patterns).
 *
 * F-7: while tracking is unavailable (client kill switch off, server flag
 * off, older backend or a failed config fetch) the page stays reachable and
 * truthful but offers NO accept/reject actions — no prompt, no identifiers.
 */
export function PrivacyPreferences() {
  const { user } = useAuth();
  const [consent, setConsent] = useState<ConsentState | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeConsent(() => {
      setConsent(readConsent()?.state ?? null);
      setLoaded(true);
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

  const decide = async (state: 'granted' | 'denied'): Promise<void> => {
    setPending(true);
    setMessage(null);
    const result =
      state === 'granted'
        ? await acceptTrackingConsent()
        : await rejectTrackingConsent({ userId: user?.id });
    setPending(false);
    setConsent(result.state);
    if (result.ok) {
      setMessage({
        tone: 'success',
        text:
          state === 'granted'
            ? 'Saved — optional analytics are now allowed on this device.'
            : 'Saved — optional analytics are now blocked on this device.',
      });
    } else {
      setMessage({
        tone: 'error',
        text: 'Your choice was applied on this device but could not be saved on the server. Please try again.',
      });
    }
  };

  if (!loaded || available === null) {
    return (
      <div className="flex justify-center py-16">
        <Spinner label="Loading privacy preferences" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Privacy preferences</h1>
      <p className="max-w-2xl text-sm leading-relaxed text-muted">
        Optional analytics help us understand how the store is used. They are first-party only
        and are never used for advertising. Shopping, accounts and checkout work identically
        whether you accept or reject. Your choice applies to this browser and syncs to the server
        (contract v{CONSENT_VERSION}).
      </p>

      <div
        role="status"
        aria-live="polite"
        className="rounded-2xl border border-line bg-surface px-4 py-3 text-sm"
      >
        Current setting:{' '}
        <span className="font-semibold text-ink">
          {consent === 'granted'
            ? 'Allowed'
            : consent === 'denied'
              ? 'Not allowed'
              : 'Not set yet'}
        </span>
      </div>

      {available === false ? (
        <Notice tone="info">
          Optional analytics are currently unavailable on this store, so there is nothing to
          accept or change right now. No analytics data is collected.
        </Notice>
      ) : null}

      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}

      {available === true ? (
        <div className="flex flex-wrap gap-3">
          <Button type="button" disabled={pending} onClick={() => void decide('granted')}>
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
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Link
          href="/privacy"
          className="inline-flex h-11 items-center rounded-xl border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-tile focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Read privacy policy
        </Link>
      </div>

      <p className="text-xs text-muted">
        Withdrawing optional analytics stops new collection immediately on this device and blocks
        future collection on the server. Historical activity records follow our retention policy
        and are not deleted automatically by this switch — use the contact page to request
        deletion of stored activity.
      </p>
    </div>
  );
}
