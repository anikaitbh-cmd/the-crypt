import type { VaultHandle } from '@crypt/core';
import { loadEntriesOrdered } from '../log/entryStore';

/**
 * Demo-only. Rewrites the description of the oldest entry (never the newest)
 * through the normal `vault.put` path, keeping its stored hash, so the chain
 * check will flag it. Returns the tampered entry's seq.
 * Throws when there are fewer than 2 entries.
 */
export async function simulateTampering(vault: VaultHandle): Promise<number> {
  const entries = await loadEntriesOrdered(vault);
  if (entries.length < 2) {
    throw new Error('At least 2 entries are needed to simulate tampering');
  }
  const target = entries[0]!;
  await vault.put({ ...target, description: `${target.description} (altered)` });
  return target.seq;
}
