/**
 * Property tests for the entry store (src/log/entryStore.ts).
 * Uses fake-indexeddb (resolved from the workspace root) like the crypt-core tests,
 * and a reduced PBKDF2 iteration count so each generated vault unlocks quickly.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { openVault, computeEntryHash, GENESIS_HASH } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { appendEntry, loadEntriesOrdered } from '../../src/log/entryStore';
import type { EntryDraft } from '../../src/log/entryStore';
import { entryContentOf } from '../../src/log/entryTypes';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 25;

let counter = 0;

async function withVault<T>(run: (vault: VaultHandle) => Promise<T>): Promise<T> {
  counter += 1;
  const vault = openVault(`witness-entry-store-${counter}`, { iterations: 1_000 });
  try {
    await vault.unlock(PASSPHRASE);
    return await run(vault);
  } finally {
    await vault.exorcise().catch(() => undefined);
  }
}

const draftArb: fc.Arbitrary<EntryDraft> = fc.record(
  {
    timestamp: fc
      .date({ min: new Date('2000-01-01T00:00:00Z'), max: new Date('2100-01-01T00:00:00Z'), noInvalidDate: true })
      .map((d) => d.toISOString()),
    description: fc.string({ minLength: 1, maxLength: 60 }),
    location: fc.string({ maxLength: 30 }),
  },
  { requiredKeys: ['timestamp', 'description'] },
);

const draftsArb = fc.array(draftArb, { maxLength: 5 });

describe('entry store properties', () => {
  /** **Validates: Requirements 4.3, 4.6, 4.7, 6.1** */
  it('Property 5: append assigns seq, location and hash', async () => {
    await fc.assert(
      fc.asyncProperty(draftsArb, draftArb, async (priorDrafts, next) => {
        await withVault(async (vault) => {
          for (const draft of priorDrafts) await appendEntry(vault, draft);
          const before = await loadEntriesOrdered(vault);
          const maxSeq = before.reduce((max, e) => Math.max(max, e.seq), 0);
          const previous = before[before.length - 1];

          const stored = await appendEntry(vault, next);

          expect(stored.seq).toBe(maxSeq + 1);
          expect(stored.location).toBe(next.location ?? '');
          expect(stored.timestamp).toBe(next.timestamp);
          expect(stored.description).toBe(next.description);
          const expectedHash = await computeEntryHash(
            entryContentOf(stored),
            previous === undefined ? GENESIS_HASH : previous.hash,
          );
          expect(stored.hash).toBe(expectedHash);

          const after = await loadEntriesOrdered(vault);
          expect(after[after.length - 1]).toEqual(stored);
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  /** **Validates: Requirements 4.8** */
  it('Property 8: newest-first view has strictly decreasing seq and preserves fields', async () => {
    await fc.assert(
      fc.asyncProperty(draftsArb, async (drafts) => {
        await withVault(async (vault) => {
          for (const draft of drafts) await appendEntry(vault, draft);

          // The newest-first view used by EntryList.
          const newestFirst = (await loadEntriesOrdered(vault)).slice().reverse();

          expect(newestFirst).toHaveLength(drafts.length);
          for (let i = 1; i < newestFirst.length; i += 1) {
            expect(newestFirst[i - 1]!.seq).toBeGreaterThan(newestFirst[i]!.seq);
          }
          newestFirst.forEach((entry, i) => {
            const draft = drafts[drafts.length - 1 - i]!;
            expect(entry.timestamp).toBe(draft.timestamp);
            expect(entry.description).toBe(draft.description);
            expect(entry.location).toBe(draft.location ?? '');
          });
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
