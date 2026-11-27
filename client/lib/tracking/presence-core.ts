/**
 * Presence heartbeat core (Phase 3B) — pure timer logic, no DOM, no React.
 *
 * Emits a dedicated, consent-aware presence signal (`session.presence`)
 * approximately every PRESENCE_INTERVAL_MS while the visitor is eligible
 * (consent granted AND tracking available) and the page is visible. This
 * keeps stationary visitors inside the admin panel's 5-minute active-session
 * window without reusing any commercial event type (page.view,
 * product.view, … are never emitted from here — presence must not inflate
 * commerce KPIs).
 *
 * Lifecycle (Task E):
 * - `start()` is idempotent → exactly ONE timer per instance, so remounts
 *   and cross-tab activity can never double-beat the same session;
 * - hidden pages suspend emission; once no beat has been emitted for
 *   `idleStopMs` (5 minutes) the timer stops entirely (idle sessions age
 *   out of the live window instead of being renewed forever);
 * - `handleVisible()` resumes a stopped heartbeat and refreshes the window
 *   immediately when the visitor returns;
 * - `stop()` is immediate — used the moment consent is withdrawn;
 * - `dispose()` clears timers/listeners on unmount.
 *
 * Session identity is NOT managed here: the emit callback goes through
 * `trackEvent`, which reuses the existing tab-scoped `al_session_id` (and
 * the availability + consent gates) — no new identifiers, no merging.
 * Each tab only ever heartbeats its own session, so multiple tabs produce
 * one beat stream per session (not duplicated beats for one session).
 */

/** ~4 minutes: comfortably inside the 5-minute live window (plan §5.4). */
export const PRESENCE_INTERVAL_MS = 4 * 60_000;
/** Stop after this long without a beat (hidden/suspended visitor). */
export const PRESENCE_IDLE_STOP_MS = 5 * 60_000;

export interface PresenceTimerFns {
  setInterval: (callback: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
}

export interface PresenceHeartbeatOptions {
  /** Invoked for every beat; must be non-throwing (trackEvent already is). */
  emit: () => void;
  /** Consent + client flag + server availability; false stops everything. */
  isEligible: () => boolean;
  /** True while the page/tab is hidden. */
  isHidden: () => boolean;
  now?: () => number;
  intervalMs?: number;
  idleStopMs?: number;
  /** Injectable timers for deterministic tests. */
  timers?: PresenceTimerFns;
}

const defaultTimers: PresenceTimerFns = {
  setInterval: (callback, ms) => globalThis.setInterval(callback, ms),
  clearInterval: (handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>),
};

export class PresenceHeartbeat {
  private readonly emit: () => void;
  private readonly isEligible: () => boolean;
  private readonly isHidden: () => boolean;
  private readonly now: () => number;
  private readonly intervalMs: number;
  private readonly idleStopMs: number;
  private readonly timers: PresenceTimerFns;

  private timer: unknown = null;
  private lastBeatAt = 0;

  constructor(options: PresenceHeartbeatOptions) {
    this.emit = options.emit;
    this.isEligible = options.isEligible;
    this.isHidden = options.isHidden;
    this.now = options.now ?? (() => Date.now());
    this.intervalMs = options.intervalMs ?? PRESENCE_INTERVAL_MS;
    this.idleStopMs = options.idleStopMs ?? PRESENCE_IDLE_STOP_MS;
    this.timers = options.timers ?? defaultTimers;
  }

  /** True while the interval timer is armed. */
  get running(): boolean {
    return this.timer !== null;
  }

  /**
   * Arm the heartbeat (idempotent) and emit one beat immediately so a fresh
   * grant or a returning visitor is inside the window right away.
   */
  start(): void {
    if (!this.isEligible() || this.timer !== null) {
      return;
    }
    this.timer = this.timers.setInterval(() => this.tick(), this.intervalMs);
    this.beat();
  }

  /** Immediate stop (consent withdrawal, unmount, eligibility loss). */
  stop(): void {
    if (this.timer !== null) {
      this.timers.clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** visibilitychange → visible: resume if stopped, refresh the window. */
  handleVisible(): void {
    if (!this.isEligible()) {
      return;
    }
    if (this.timer === null) {
      this.timer = this.timers.setInterval(() => this.tick(), this.intervalMs);
    }
    this.beat();
  }

  /** visibilitychange → hidden: emission is suspended on the next tick. */
  handleHidden(): void {
    // Nothing to do: ticks skip emission while hidden and stop after the
    // idle threshold (the ActivityTracker beacon handles the queue flush).
  }

  dispose(): void {
    this.stop();
  }

  private tick(): void {
    if (!this.isEligible()) {
      this.stop();
      return;
    }
    if (this.isHidden()) {
      if (this.now() - this.lastBeatAt >= this.idleStopMs) {
        this.stop();
      }
      return;
    }
    this.beat();
  }

  private beat(): void {
    this.lastBeatAt = this.now();
    try {
      this.emit();
    } catch {
      // Presence must never break the storefront (trackEvent also swallows).
    }
  }
}
