import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PresenceHeartbeat,
  PRESENCE_IDLE_STOP_MS,
  PRESENCE_INTERVAL_MS,
} from '../tracking/presence-core.ts';

/**
 * Phase 3B presence heartbeat — timer, visibility, idle-stop, eligibility
 * and duplicate-start behaviour with injected clock/timers (no real waits).
 */

interface Harness {
  hb: PresenceHeartbeat;
  beats: number[];
  fire: () => void;
  setEligible: (value: boolean) => void;
  setHidden: (value: boolean) => void;
  advance: (ms: number) => void;
  isRunning: () => boolean;
  clearCount: () => number;
}

const makeHarness = (): Harness => {
  let now = 1_000_000;
  let tick: (() => void) | null = null;
  let clears = 0;
  let eligible = true;
  let hidden = false;
  const beats: number[] = [];
  const hb = new PresenceHeartbeat({
    emit: () => beats.push(now),
    isEligible: () => eligible,
    isHidden: () => hidden,
    now: () => now,
    intervalMs: PRESENCE_INTERVAL_MS,
    idleStopMs: PRESENCE_IDLE_STOP_MS,
    timers: {
      setInterval: (callback) => {
        tick = callback;
        return 1;
      },
      clearInterval: () => {
        clears += 1;
        tick = null;
      },
    },
  });
  return {
    hb,
    beats,
    fire: () => tick?.(),
    setEligible: (value) => {
      eligible = value;
    },
    setHidden: (value) => {
      hidden = value;
    },
    advance: (ms) => {
      now += ms;
    },
    isRunning: () => tick !== null,
    clearCount: () => clears,
  };
};

describe('Phase 3B - presence heartbeat core', () => {
  it('uses the planned 4-minute interval and 5-minute idle threshold', () => {
    assert.equal(PRESENCE_INTERVAL_MS, 4 * 60_000);
    assert.equal(PRESENCE_IDLE_STOP_MS, 5 * 60_000);
  });

  it('start() emits immediately, beats on every visible tick, and is idempotent', () => {
    const h = makeHarness();
    h.hb.start();
    assert.equal(h.beats.length, 1, 'immediate beat places the session in the window');
    assert.equal(h.isRunning(), true);

    h.fire();
    h.fire();
    assert.equal(h.beats.length, 3, 'one beat per tick while visible and eligible');

    h.hb.start(); // duplicate start (remount / double subscribe)
    h.fire();
    assert.equal(h.beats.length, 4, 'no second timer — duplicate start is a no-op');
    assert.equal(h.clearCount(), 0);
  });

  it('does not start while ineligible (no consent / tracking unavailable)', () => {
    const h = makeHarness();
    h.setEligible(false);
    h.hb.start();
    assert.equal(h.isRunning(), false, 'no timer is armed');
    assert.equal(h.beats.length, 0, 'no beats');
  });

  it('suspends while hidden and stops after the 5-minute inactivity threshold', () => {
    const h = makeHarness();
    h.hb.start();
    assert.equal(h.beats.length, 1);

    h.setHidden(true);
    h.advance(PRESENCE_INTERVAL_MS);
    h.fire();
    assert.equal(h.beats.length, 1, 'no beat while hidden');
    assert.equal(h.isRunning(), true, 'still armed before the idle threshold');

    h.advance(PRESENCE_IDLE_STOP_MS); // now > 5 min since the last beat
    h.fire();
    assert.equal(h.isRunning(), false, 'idle timer stopped');
    assert.equal(h.beats.length, 1, 'no beat on the stopping tick');
    assert.equal(h.clearCount(), 1, 'interval cleared');
  });

  it('resumes with an immediate refresh beat when the visitor returns', () => {
    const h = makeHarness();
    h.hb.start();
    h.setHidden(true);
    h.advance(PRESENCE_INTERVAL_MS);
    h.fire();
    h.advance(PRESENCE_IDLE_STOP_MS);
    h.fire();
    assert.equal(h.isRunning(), false);

    h.setHidden(false);
    h.hb.handleVisible();
    assert.equal(h.isRunning(), true, 'restarted on return');
    assert.equal(h.beats.length, 2, 'immediate beat refreshes the window');
    h.fire();
    assert.equal(h.beats.length, 3, 'ticks resume');
  });

  it('stops immediately when eligibility is lost (consent withdrawal)', () => {
    const h = makeHarness();
    h.hb.start();
    assert.equal(h.beats.length, 1);

    h.setEligible(false);
    h.hb.handleVisible(); // visibility event after withdrawal must not beat
    assert.equal(h.beats.length, 1, 'no beat after withdrawal');
    h.fire();
    assert.equal(h.isRunning(), false, 'tick detects ineligible and stops');
  });

  it('stop() and dispose() clear the timer immediately', () => {
    const h = makeHarness();
    h.hb.start();
    h.hb.stop();
    assert.equal(h.isRunning(), false);
    assert.equal(h.clearCount(), 1);

    h.hb.start();
    assert.equal(h.isRunning(), true);
    h.hb.dispose();
    assert.equal(h.isRunning(), false);
    assert.equal(h.clearCount(), 2);
  });

  it('an emit failure never escapes (storefront isolation)', () => {
    const now = 0;
    const hb = new PresenceHeartbeat({
      emit: () => {
        throw new Error('bridge exploded');
      },
      isEligible: () => true,
      isHidden: () => false,
      now: () => now,
      timers: {
        setInterval: () => 1,
        clearInterval: () => undefined,
      },
    });
    assert.doesNotThrow(() => hb.start());
    hb.dispose();
  });
});
