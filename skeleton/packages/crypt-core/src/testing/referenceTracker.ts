/**
 * Reference-tracking fixture for property tests.
 *
 * Session code (lock, exorcise) MUST call `release` for every key and
 * plaintext record reference it previously `register`ed. Tests assert
 * `tracker.liveCount() === 0` after those operations.
 *
 * Design constraints:
 * - Counts explicit register/release calls only — no WeakRef, no GC.
 * - `release` is a no-op (clamped to 0) if called more times than `register`.
 * - Exported via the `./testing` subpath; never imported by runtime code.
 */

export interface ReferenceTracker {
  /** Mark a key or plaintext record reference as held. */
  register(ref: unknown, label?: string): void;
  /** Mark a reference as released. Decrements count; minimum 0. */
  release(ref: unknown): void;
  /** Number of registered-but-not-yet-released references. */
  liveCount(): number;
  /** Clear all state between test runs. */
  reset(): void;
}

/**
 * Create a fresh, independent tracker instance.
 *
 * Internal storage: `Map<unknown, { label: string; count: number }>`.
 * - `register` adds an entry (or increments count if already present).
 * - `release` decrements (floored at 0).
 * - `liveCount` sums every entry whose count > 0.
 * - `reset` clears the map entirely.
 */
export function createTracker(): ReferenceTracker {
  const store = new Map<unknown, { label: string; count: number }>();

  return {
    register(ref: unknown, label = ''): void {
      const entry = store.get(ref);
      if (entry === undefined) {
        store.set(ref, { label, count: 1 });
      } else {
        entry.count += 1;
      }
    },

    release(ref: unknown): void {
      const entry = store.get(ref);
      if (entry === undefined) {
        return; // never registered; no-op
      }
      if (entry.count > 0) {
        entry.count -= 1;
      }
    },

    liveCount(): number {
      let total = 0;
      for (const entry of store.values()) {
        if (entry.count > 0) {
          total += entry.count;
        }
      }
      return total;
    },

    reset(): void {
      store.clear();
    },
  };
}

/**
 * Singleton tracker used by session code at runtime.
 *
 * Session modules import this directly:
 *   import { defaultTracker } from '@crypt/core/testing';
 * Tests can call `defaultTracker.reset()` between runs to start clean.
 */
export const defaultTracker: ReferenceTracker = createTracker();
