import type { EntryContent } from '@crypt/core';

/** One stored incident entry. The whole object is one encrypted vault record. */
export interface Entry {
  /** Vault record id, assigned by `vault.put`. */
  id: string;
  seq: number;
  /** ISO 8601 */
  timestamp: string;
  description: string;
  /** Empty string when no location was given. */
  location: string;
  /** computeEntryHash(entryContentOf(this), previous entry's hash or GENESIS_HASH) */
  hash: string;
}

/** The fields that feed the hash: everything except id and hash. */
export function entryContentOf(entry: Entry): EntryContent {
  return {
    seq: entry.seq,
    timestamp: entry.timestamp,
    description: entry.description,
    location: entry.location,
  };
}
