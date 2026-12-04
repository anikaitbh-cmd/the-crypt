/**
 * Hash chain for tamper-evident entries.
 *
 * Each entry's hash covers its content plus the previous entry's hash, so any
 * edit, mid-chain deletion, or reordering breaks the chain from that point on.
 * This is the only module that computes these hashes.
 */

export interface EntryContent {
  seq: number;
  /** ISO 8601 */
  timestamp: string;
  description: string;
  /** '' when there is no location note */
  location: string;
}

/** An entry as stored and as handed to verifyChain: content plus its own hash. */
export type ChainEntry = EntryContent & { hash: string };

/** Previous-hash value for the entry at index 0 (64 zeros). */
export const GENESIS_HASH: string = '0'.repeat(64);

/**
 * Fixed-field-order JSON. The object literal lists keys in a constant order,
 * so the same inputs always give the same string and different inputs never do.
 */
function canonicalEncode(content: EntryContent, previousHash: string): string {
  return JSON.stringify({
    seq: content.seq,
    timestamp: content.timestamp,
    description: content.description,
    location: content.location,
    previousHash,
  });
}

/** SHA-256 of the canonical encoding, as 64 lowercase hex characters. */
export async function computeEntryHash(
  content: EntryContent,
  previousHash: string,
): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalEncode(content, previousHash));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Index (0-based) of the first entry whose stored hash does not match the hash
 * computed from its content and the previous entry's stored hash (GENESIS_HASH
 * for index 0). Returns null when every entry matches.
 */
export async function verifyChain(entries: ChainEntry[]): Promise<number | null> {
  let previousHash = GENESIS_HASH;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const expected = await computeEntryHash(entry, previousHash);
    if (entry.hash !== expected) return i;
    previousHash = entry.hash;
  }
  return null;
}
