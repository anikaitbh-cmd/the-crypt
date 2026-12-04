/** Property 18: Demo Mode is active only for demo=1. */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { isDemoMode } from '../../src/integrity/demoMode';

describe('demo mode properties', () => {
  /** **Validates: Requirements 7.1, 7.6** */
  it('Property 18: true only when demo equals exactly "1"', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), (value) => {
        const search = `?demo=${encodeURIComponent(value)}`;
        expect(isDemoMode(search)).toBe(value === '1');
      }),
      { numRuns: 200 },
    );
  });

  /** **Validates: Requirements 7.1, 7.6** */
  it('Property 18: other parameters never enable demo mode', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 8 }).filter((k) => k !== 'demo'),
        fc.string({ maxLength: 8 }),
        (key, value) => {
          const search = `?${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
          expect(isDemoMode(search)).toBe(false);
        },
      ),
      { numRuns: 200 },
    );
  });

  /** **Validates: Requirements 7.1, 7.6** */
  it.each(['', '?', '?demo', '?demo=', '?demo=10', '?demo=true', '?Demo=1', '?DEMO=1', '?demo=0', '?demo=%201'])(
    'is false for %j',
    (search) => {
      expect(isDemoMode(search)).toBe(false);
    },
  );

  /** **Validates: Requirements 7.1** */
  it.each(['?demo=1', 'demo=1', '?a=b&demo=1', '?demo=1&a=b'])('is true for %j', (search) => {
    expect(isDemoMode(search)).toBe(true);
  });
});
