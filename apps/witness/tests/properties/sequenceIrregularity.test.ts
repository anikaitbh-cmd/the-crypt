/**
 * Property test for findSequenceIrregularity (src/log/entryStore.ts).
 * Pure function over entries sorted by seq, so no vault is needed.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { findSequenceIrregularity } from '../../src/log/entryStore';
import type { Entry } from '../../src/log/entryTypes';

function entryWithSeq(seq: number, index: number): Entry {
  return {
    id: `id-${index}`,
    seq,
    timestamp: '2024-01-01T00:00:00.000Z',
    description: `entry ${index}`,
    location: '',
    hash: `hash-${index}`,
  };
}

/** Lists sorted by seq, with seq values drawn from a small range so gaps and duplicates are common. */
const sortedSeqsArb = fc
  .array(fc.integer({ min: 1, max: 12 }), { maxLength: 10 })
  .map((seqs) => seqs.slice().sort((a, b) => a - b));

describe('sequence irregularity properties', () => {
  /** **Validates: Requirements 6.6** */
  it('Property 16: reports the first position where seq departs from 1..n, or null', () => {
    fc.assert(
      fc.property(sortedSeqsArb, (seqs) => {
        const entries = seqs.map(entryWithSeq);
        const result = findSequenceIrregularity(entries);

        const firstBad = seqs.findIndex((seq, i) => seq !== i + 1);
        if (firstBad === -1) {
          expect(result).toBeNull();
        } else {
          expect(result).toBe(firstBad);
          // Everything before the reported index is regular.
          for (let i = 0; i < firstBad; i += 1) expect(seqs[i]).toBe(i + 1);
        }
      }),
      { numRuns: 200 },
    );
  });

  /** **Validates: Requirements 6.6** */
  it('Property 16: exactly 1..n reports nothing', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 30 }), (n) => {
        const entries = Array.from({ length: n }, (_, i) => entryWithSeq(i + 1, i));
        expect(findSequenceIrregularity(entries)).toBeNull();
      }),
    );
  });

  /** **Validates: Requirements 6.6** */
  it('Property 16: removing or duplicating one entry from 1..n is reported at that position', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 20 }),
        fc.nat(),
        fc.boolean(),
        (n, pick, duplicate) => {
          const seqs = Array.from({ length: n }, (_, i) => i + 1);
          // Never pick the last element for removal: dropping the newest entry leaves a valid 1..n-1.
          const at = pick % (duplicate ? n : n - 1);
          if (duplicate) seqs.splice(at, 0, seqs[at]!);
          else seqs.splice(at, 1);
          const result = findSequenceIrregularity(seqs.map(entryWithSeq));
          // Duplicate of seq s at index `at` first goes wrong at at+1; a removal first goes wrong at `at`.
          expect(result).toBe(duplicate ? at + 1 : at);
        },
      ),
    );
  });
});
