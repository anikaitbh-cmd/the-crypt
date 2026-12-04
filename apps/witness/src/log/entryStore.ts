import { computeEntryHash, GENESIS_HASH } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import type { Entry } from './entryTypes';

export interface EntryDraft {
  timestamp: string;
  description: string;
  location?: string;
}

/** Load every entry, sorted by ascending seq (list() itself sorts by id). */
export async function loadEntriesOrdered(vault: VaultHandle): Promise<Entry[]> {
  const records = await vault.list();
  return (records as unknown as Entry[]).slice().sort((a, b) => a.seq - b.seq);
}

function nextSeqOf(entries: Entry[]): number {
  let max = 0;
  for (const entry of entries) {
    if (entry.seq > max) max = entry.seq;
  }
  return max + 1;
}

/** max(seq) + 1, or 1 when there are no entries. */
export async function nextSeq(vault: VaultHandle): Promise<number> {
  return nextSeqOf(await loadEntriesOrdered(vault));
}

/**
 * Append a new entry linked to the entry with the highest seq (or to
 * GENESIS_HASH when none exists). Returns the stored entry.
 */
export async function appendEntry(vault: VaultHandle, draft: EntryDraft): Promise<Entry> {
  const entries = await loadEntriesOrdered(vault);
  const seq = nextSeqOf(entries);
  const previous = entries.length > 0 ? entries[entries.length - 1] : undefined;
  const previousHash = previous === undefined ? GENESIS_HASH : previous.hash;

  const content = {
    seq,
    timestamp: draft.timestamp,
    description: draft.description,
    location: draft.location ?? '',
  };
  const hash = await computeEntryHash(content, previousHash);

  // No id yet: put assigns one and returns it.
  const id = await vault.put({ ...content, hash });
  const entry: Entry = { id, ...content, hash };
  return entry;
}

/**
 * Index of the first entry whose seq is not its 1-based position
 * (a gap or a duplicate), or null if seqs are exactly 1..n.
 * Expects entries already sorted by seq.
 */
export function findSequenceIrregularity(entries: Entry[]): number | null {
  for (let i = 0; i < entries.length; i += 1) {
    if (entries[i]?.seq !== i + 1) return i;
  }
  return null;
}
