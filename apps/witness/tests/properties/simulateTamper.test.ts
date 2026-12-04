/**
 * Property 17: simulated tampering changes exactly one non-newest entry and
 * verification detects it at that entry. Uses fake-indexeddb with a real vault.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { openVault, verifyChain } from '@crypt/core';
import type { ChainEntry, VaultHandle } from '@crypt/core';
import { appendEntry, loadEntriesOrdered } from '../../src/log/entryStore';
import type { EntryDraft } from '../../src/log/entryStore';
import { simulateTampering } from '../../src/integrity/simulateTamper';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 25;
let counter = 0;

async function withVault<T>(run: (vault: VaultHandle) => Promise<T>): Promise<T> {
  counter += 1;
  const vault = openVault(`witness-simulate-tamper-${counter}`, { iterations: 1_000 });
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

function toChain(entries: Awaited<ReturnType<typeof loadEntriesOrdered>>): ChainEntry[] {
  return entries.map(({ seq, timestamp, description, location, hash }) => ({
    seq,
    timestamp,
    description,
    location,
    hash,
  }));
}

describe('simulateTampering properties', () => {
  /** **Validates: Requirements 7.2, 7.3, 7.4** */
  it('Property 17: changes exactly one non-newest entry and verification flags it', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(draftArb, { minLength: 2, maxLength: 5 }), async (drafts) => {
        await withVault(async (vault) => {
          for (const draft of drafts) await appendEntry(vault, draft);
          const before = await loadEntriesOrdered(vault);
          expect(await verifyChain(toChain(before))).toBeNull();

          const seq = await simulateTampering(vault);
          const after = await loadEntriesOrdered(vault);

          expect(after).toHaveLength(before.length);
          const changedIndexes = after
            .map((entry, i) => (JSON.stringify(entry) === JSON.stringify(before[i]) ? -1 : i))
            .filter((i) => i >= 0);
          expect(changedIndexes).toHaveLength(1);
          const index = changedIndexes[0]!;
          expect(index).toBeLessThan(after.length - 1);
          expect(after[index]!.seq).toBe(seq);
          expect(after[index]!.hash).toBe(before[index]!.hash);
          expect(after[index]!.description).not.toBe(before[index]!.description);

          expect(await verifyChain(toChain(after))).toBe(index);
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  /** **Validates: Requirements 7.5** */
  it('throws and changes nothing with fewer than 2 entries', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(draftArb, { maxLength: 1 }), async (drafts) => {
        await withVault(async (vault) => {
          for (const draft of drafts) await appendEntry(vault, draft);
          const before = await loadEntriesOrdered(vault);
          await expect(simulateTampering(vault)).rejects.toThrow();
          expect(await loadEntriesOrdered(vault)).toEqual(before);
        });
      }),
      { numRuns: 10 },
    );
  });
});
