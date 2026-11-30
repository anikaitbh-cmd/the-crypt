/**
 * Fake-IndexedDB test fixture for property tests 5, 8, 9 and later storage/vault tests.
 *
 * `fake-indexeddb/auto` is imported in `tests/fixtures/setup.ts` (a Vitest
 * `setupFiles` entry), so by the time any test runs `globalThis.indexedDB` is
 * already the in-memory fake. This module builds on that foundation and
 * provides three helpers that all property tests that inspect raw database
 * contents can import from a single place.
 */

import type { IDBPDatabase } from 'idb';
import { openDb, dumpDatabase } from '../../src/storage';

// ─── freshDb ─────────────────────────────────────────────────────────────────

/**
 * Create a fresh, isolated fake-indexeddb database for one test run.
 *
 * If `dbName` is omitted a random UUID is used so that concurrent property
 * test iterations never share state. The returned `db` handle is an open
 * `IDBPDatabase`; callers should close it (or let the test tear-down handle
 * it) when done.
 *
 * @param dbName  Optional explicit database name. Defaults to a random UUID.
 * @returns       The resolved name and an open `IDBPDatabase` handle.
 */
export async function freshDb(
  dbName?: string,
): Promise<{ dbName: string; db: IDBPDatabase }> {
  const name = dbName ?? crypto.randomUUID();
  const db = await openDb(name);
  return { dbName: name, db };
}

// ─── dumpRaw ─────────────────────────────────────────────────────────────────

/**
 * Re-export of `dumpDatabase` from `src/storage.ts`.
 *
 * Returns the entire vault database serialised as a `Uint8Array` of UTF-8
 * JSON bytes, with every `Uint8Array` value base64-encoded for lossless
 * round-tripping. Property tests that need to verify no plaintext leaked into
 * the database (P5, P8, P9) import from here rather than directly from the
 * storage module.
 *
 * @param dbName  The database name to dump, e.g. `"witness-vault"`.
 */
export async function dumpRaw(dbName: string): Promise<Uint8Array> {
  return dumpDatabase(dbName);
}

// ─── searchDump ───────────────────────────────────────────────────────────────

/**
 * Check whether a 24-character alphanumeric marker appears anywhere in a raw
 * database dump produced by `dumpRaw`.
 *
 * The dump is UTF-8 JSON; Uint8Array values in it are base64-encoded. A random
 * 24-character alphanumeric marker is statistically impossible to appear in
 * random base64 ciphertext, so a `true` return conclusively indicates that the
 * marker was stored in plaintext somewhere in the database.
 *
 * Usage in property tests:
 *   ```ts
 *   const dump = await dumpRaw(dbName);
 *   expect(searchDump(dump, marker)).toBe(false); // no plaintext leaked
 *   ```
 *
 * @param dump    The `Uint8Array` returned by `dumpRaw`.
 * @param marker  The 24-character alphanumeric marker to search for.
 * @returns       `true` if the marker appears anywhere in the decoded dump;
 *                `false` otherwise.
 */
export function searchDump(dump: Uint8Array, marker: string): boolean {
  const text = new TextDecoder().decode(dump);
  return text.includes(marker);
}
