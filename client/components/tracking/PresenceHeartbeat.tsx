'use client';

import { useEffect } from 'react';
import { trackEvent } from '@/components/providers/ActivityTracker';
import { hasTrackingConsent, subscribeConsent } from '@/lib/consent/tracking-consent';
import { resolveTrackingAvailability } from '@/lib/tracking/availability';
import { PresenceHeartbeat as PresenceHeartbeatCore } from '@/lib/tracking/presence-core';

/**
 * Presence heartbeat wiring (Phase 3B Task E).
 *
 * Renders nothing. One `PresenceHeartbeat` instance per tab:
 * - starts only when tracking is AVAILABLE (client flag + server flag) AND
 *   consent is granted — otherwise no timer exists at all;
 * - stops IMMEDIATELY on consent withdrawal (same-tab event or cross-tab
 *   `storage` notification) and on unmount (`dispose`);
 * - suspends while the page is hidden and stops after the 5-minute
 *   inactivity threshold; resumes (with an immediate refresh beat) when the
 *   visitor returns;
 * - emits `session.presence` through the central `trackEvent` bridge, which
 *   reuses the existing tab-scoped session id and applies the consent,
 *   availability and route-allowlist gates — no new identifiers, no
 *   form/input data, no commerce events.
 *
 * Duplicate suppression: `start()` is idempotent (single timer per instance)
 * and the tracker's short dedupe window absorbs back-to-back beats; each tab
 * only ever heartbeats its OWN session id, so multiple tabs yield one beat
 * stream per session rather than duplicated beats for a single session.
 */
export function PresenceHeartbeat() {
  useEffect(() => {
    let disposed = false;
    let available = false;

    const heartbeat = new PresenceHeartbeatCore({
      emit: () => trackEvent({ type: 'session.presence' }),
      isEligible: () => available && hasTrackingConsent(),
      isHidden: () => document.visibilityState === 'hidden',
    });

    const onVisibility = (): void => {
      if (disposed) {
        return;
      }
      if (document.visibilityState === 'visible') {
        heartbeat.handleVisible();
      } else {
        heartbeat.handleHidden();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    void resolveTrackingAvailability().then((ok) => {
      if (disposed) {
        return;
      }
      available = ok;
      if (ok && hasTrackingConsent()) {
        heartbeat.start();
      }
    });

    const unsubscribe = subscribeConsent(() => {
      if (disposed) {
        return;
      }
      if (hasTrackingConsent()) {
        // Idempotent: starts once, or resumes after a stop.
        if (!heartbeat.running) {
          heartbeat.start();
        }
      } else {
        heartbeat.stop();
      }
    });

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      unsubscribe();
      heartbeat.dispose();
    };
  }, []);

  return null;
}
