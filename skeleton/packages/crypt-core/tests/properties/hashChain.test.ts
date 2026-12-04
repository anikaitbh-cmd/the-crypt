/**
 * Property-based tests for the hash chain helper.
 *
 * **Feature: witness-app, Property 10: Untouched hash chains verify as intact**
 * **Feature: witness-app, Property 11: Modifying content changes the detected index**
 * **Feature: witness-app, Property 12: Removing a non-last entry is detected at its position**
 * **Feature: witness-app, Property 13: Swapping two entries is detected at the earlier position**
 * **Feature: witness-app, Property 14: Replacing a stored hash is detected at that index**
 * **Feature: witness-app, Property 15: computeEntryHash is deterministic**
 */

import * as fc from 'fast-check';
import { describe, it, expect } from 'vitest';
import { computeEntryHash, verifyChain, GENESIS_HASH } from '../../src/hashChain.js';
import type { ChainEntry, EntryContent } from '../../src/hashChain.js';

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

/** Text that includes empty strings, ASCII, and non-ASCII (incl. astral) characters. */
const text = fc.oneof(
  fc.constant(''),
  fc.string({ maxLength: 40 }),
  fc.fullUnicodeString({ maxLength: 40 }),
  fc.constantFrom('é', '日本語', '😀', 'Привет', '\u0000', 'a\u0301'),
);

const timestamp = fc
  .date({ min: new Date('2000-01-01T00:00:00Z'), max: new Date('2100-01-01T00:00:00Z') })
  .map((d) => d.toISOString());

const content = (seq: number): fc.Arbitrary<EntryContent> =>
  fc.record({
    seq: fc.constant(seq),
    timestamp,
    description: text,
    location: text,
  });

/** Contents with distinct, increasing seq values (so all entries are distinct). */
const contents = (minLength: number): fc.Arbitrary<EntryContent[]> =>
  fc
    .integer({ min: minLength, max: 8 })
    .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => content(i + 1))));

async function buildChain(items: EntryContent[]): Promise<ChainEntry[]> {
  const chain: ChainEntry[] = [];
  let previousHash = GENESIS_HASH;
  for (const item of items) {
    const hash = await computeEntryHash(item, previousHash);
    chain.push({ ...item, hash });
    previousHash = hash;
  }
  return chain;
}

/** A chain of at least `minLength` entries plus an index into it. */
const chainWithIndex = (minLength: number, maxIndexFromEnd = 0) =>
  contents(minLength).chain((items) =>
    fc.tuple(
      fc.constant(items),
      fc.integer({ min: 0, max: items.length - 1 - maxIndexFromEnd }),
    ),
  );

const runs = { numRuns: 50 };

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe('hash chain properties', () => {
  it('Property 10: untouched chains verify as intact', async () => {
    // **Validates: Requirements 5.7**
    await fc.assert(
      fc.asyncProperty(contents(0), async (items) => {
        expect(await verifyChain(await buildChain(items))).toBeNull();
      }),
      runs,
    );
  });

  it('Property 11: modifying any content field is detected at that index', async () => {
    // **Validates: Requirements 5.8**
    await fc.assert(
      fc.asyncProperty(
        chainWithIndex(1),
        fc.constantFrom<keyof EntryContent>('seq', 'timestamp', 'description', 'location'),
        text,
        async ([items, i], field, replacement) => {
          const chain = await buildChain(items);
          const entry = { ...chain[i]! };
          if (field === 'seq') entry.seq = entry.seq + 1;
          else entry[field] = entry[field] + replacement + 'x'; // always differs from the original
          chain[i] = entry;
          expect(await verifyChain(chain)).toBe(i);
        },
      ),
      runs,
    );
  });

  it('Property 12: removing a non-last entry is detected at its position', async () => {
    // **Validates: Requirements 5.9**
    await fc.assert(
      fc.asyncProperty(chainWithIndex(2, 1), async ([items, i]) => {
        const chain = await buildChain(items);
        chain.splice(i, 1);
        expect(await verifyChain(chain)).toBe(i);
      }),
      runs,
    );
  });

  it('Property 13: swapping two entries is detected at the earlier position', async () => {
    // **Validates: Requirements 5.10**
    await fc.assert(
      fc.asyncProperty(
        contents(2).chain((items) =>
          fc
            .tuple(
              fc.integer({ min: 0, max: items.length - 1 }),
              fc.integer({ min: 0, max: items.length - 1 }),
            )
            .filter(([a, b]) => a < b)
            .map(([a, b]) => [items, a, b] as const),
        ),
        async ([items, i, j]) => {
          const chain = await buildChain(items);
          [chain[i], chain[j]] = [chain[j]!, chain[i]!];
          expect(await verifyChain(chain)).toBe(i);
        },
      ),
      runs,
    );
  });

  it('Property 14: replacing a stored hash is detected at that index', async () => {
    // **Validates: Requirements 5.11**
    await fc.assert(
      fc.asyncProperty(
        chainWithIndex(1),
        fc.string({ maxLength: 70 }),
        async ([items, i], replacement) => {
          const chain = await buildChain(items);
          const original = chain[i]!.hash;
          chain[i] = { ...chain[i]!, hash: replacement === original ? '' : replacement };
          expect(await verifyChain(chain)).toBe(i);
        },
      ),
      runs,
    );
  });

  it('Property 15: computeEntryHash is deterministic', async () => {
    // **Validates: Requirements 5.12**
    await fc.assert(
      fc.asyncProperty(
        fc.record({ seq: fc.integer(), timestamp: text, description: text, location: text }),
        text,
        async (entryContent, previousHash) => {
          const first = await computeEntryHash(entryContent, previousHash);
          const second = await computeEntryHash({ ...entryContent }, previousHash);
          expect(second).toBe(first);
          expect(first).toMatch(/^[0-9a-f]{64}$/);
        },
      ),
      runs,
    );
  });
});
