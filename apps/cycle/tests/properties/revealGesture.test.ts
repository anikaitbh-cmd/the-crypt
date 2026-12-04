import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import {
  REVEAL_HOLD_MS,
  createHoldTimer,
  createRevealHandlers,
  isRevealed,
} from '../../src/weather/revealGesture';

/**
 * Feature: cycle-app, Property 12: Reveal gesture triggers exactly at the 800ms hold threshold
 *
 * **Validates: Requirements 2.2, 2.3, 2.7**
 */

const shortHoldArb = fc.integer({ min: 0, max: REVEAL_HOLD_MS - 1 });
const longHoldArb = fc.integer({ min: REVEAL_HOLD_MS, max: 10_000 });
const revealKeyArb = fc.constantFrom('Enter', ' ');
const inputArb = fc.constantFrom<'pointer' | 'keyboard'>('pointer', 'keyboard');

describe('Property 12: reveal gesture threshold', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('isRevealed is true exactly when the hold is at least 800ms', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000 }), (holdMs) => {
        expect(isRevealed(holdMs)).toBe(holdMs >= 800);
      }),
    );
    expect(isRevealed(799)).toBe(false);
    expect(isRevealed(800)).toBe(true);
  });

  it('a hold timer released before 800ms never reveals', () => {
    fc.assert(
      fc.property(shortHoldArb, (holdMs) => {
        const onReveal = vi.fn();
        const timer = createHoldTimer({ onReveal });
        timer.start();
        vi.advanceTimersByTime(holdMs);
        timer.cancel();
        vi.advanceTimersByTime(10_000);
        expect(onReveal).not.toHaveBeenCalled();
      }),
    );
  });

  it('a hold timer held for 800ms or more reveals exactly once', () => {
    fc.assert(
      fc.property(longHoldArb, (holdMs) => {
        const onReveal = vi.fn();
        const timer = createHoldTimer({ onReveal });
        timer.start();
        vi.advanceTimersByTime(holdMs);
        timer.cancel();
        expect(onReveal).toHaveBeenCalledTimes(1);
      }),
    );
  });

  it('pointer and Enter/Space holds share the same threshold', () => {
    fc.assert(
      fc.property(inputArb, revealKeyArb, fc.integer({ min: 0, max: 3000 }), (input, key, holdMs) => {
        const onReveal = vi.fn();
        const handlers = createRevealHandlers(createHoldTimer({ onReveal }));
        const preventDefault = vi.fn();

        if (input === 'pointer') handlers.onPointerDown();
        else handlers.onKeyDown({ key, preventDefault });

        vi.advanceTimersByTime(holdMs);

        if (input === 'pointer') handlers.onPointerUp();
        else handlers.onKeyUp({ key });

        expect(onReveal).toHaveBeenCalledTimes(isRevealed(holdMs) ? 1 : 0);
      }),
    );
  });

  it('key auto-repeat does not restart the hold', () => {
    const onReveal = vi.fn();
    const handlers = createRevealHandlers(createHoldTimer({ onReveal }));
    const event = { key: 'Enter', preventDefault: vi.fn() };
    handlers.onKeyDown(event);
    vi.advanceTimersByTime(500);
    handlers.onKeyDown(event);
    vi.advanceTimersByTime(300);
    expect(onReveal).toHaveBeenCalledTimes(1);
  });

  it('other keys do not start a hold', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 8 }).filter((k) => k !== 'Enter' && k !== ' ' && k !== 'Spacebar'),
        (key) => {
          const onReveal = vi.fn();
          const handlers = createRevealHandlers(createHoldTimer({ onReveal }));
          handlers.onKeyDown({ key, preventDefault: vi.fn() });
          vi.advanceTimersByTime(5000);
          expect(onReveal).not.toHaveBeenCalled();
        },
      ),
    );
  });
});
