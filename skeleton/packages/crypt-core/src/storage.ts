/**
 * IndexedDB storage layer — the only code in crypt-core that talks to IndexedDB.
 *
 * This layer stores and retrieves only opaque encrypted blobs. It never sees
 * plaintext records, field values, or passphrases. The schema has two stores:
 *
 *   "meta"    — keyed by a string key; holds the salt (Uint8Array), the verifier
 *               ({ iv, ciphertext }), and the schema version number.
 *   "records" — keyed by record id; holds StoredRecord { id, iv, ciphertext }.
 *
 * Requirements: 1.2, 2.1, 2.2, 2.4
 */

import { openDB, deleteDB } from 'idb';
import type { IDBPDatabase } from 'idb';

// ─── Schema version ───────────────────────────────────────────────────────────

const SCHEMA_VERSION = 1;

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * The encrypted form of a record as it lives in IndexedDB.
 * Never contains plaintext; only the opaque id (AES-GCM AAD),
 * the random IV, and the ciphertext.
 */
export interface StoredRecord {
  /** Record identifier — also the AES-GCM additional data. */
  id: string;
  /** 96-bit (12-byte) IV, fresh per encryption. */
  iv: Uint8Array;
  /** AES-GCM ciphertext + 128-bit auth tag of JSON.stringify(record). */
  ciphertext: Uint8Array;
}

/** Verifier value stored in the meta store for fast unlock-check. */
interface StoredVerifier {
  iv: Uint8Array;
  ciphertext: Uint8Array;
}

// ─── Database open / upgrade ──────────────────────────────────────────────────

/**
 * Open (or upgrade) the vault database identified by `dbName`.
 *
 * Creates both object stores on first open and sets the `version` meta entry.
 * Re-opening an existing database with the same version is a no-op upgrade.
 *
 * @param dbName  The database name, e.g. `"witness-vault"`.
 * @returns       A typed `IDBPDatabase` handle.
 */
export async function openDb(dbName: string): Promise<IDBPDatabase> {
  return openDB(dbName, SCHEMA_VERSION, {
    upgrade(db, _oldVersion, _newVersion, tx) {
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('records')) {
        db.createObjectStore('records', { keyPath: 'id' });
      }
      // Record the schema version in the meta store.
      void tx.objectStore('meta').put({ key: 'version', value: SCHEMA_VERSION });
    },
  });
}

// ─── Salt ─────────────────────────────────────────────────────────────────────

/**
 * Read the 16-byte salt from the `meta` store.
 *
 * Returns `undefined` if no salt has been written yet (new / empty vault).
 */
export async function readSalt(db: IDBPDatabase): Promise<Uint8Array | undefined> {
  const entry = await db.get('meta', 'salt') as { key: string; value: Uint8Array } | undefined;
  return entry?.value;
}

/**
 * Write (or overwrite) the 16-byte salt in the `meta` store.
 *
 * The salt is stored unencrypted — it is not secret; it prevents precomputed
 * attacks across vaults (Requirement 1.2).
 */
export async function writeSalt(db: IDBPDatabase, salt: Uint8Array): Promise<void> {
  await db.put('meta', { key: 'salt', value: salt });
}

// ─── Verifier ─────────────────────────────────────────────────────────────────

/**
 * Read the verifier blob from the `meta` store.
 *
 * Returns `undefined` if no verifier has been written yet.
 * The verifier is a small known-plaintext check value encrypted with the
 * derived key; decrypting it on unlock confirms the passphrase is correct
 * without having to touch any real records.
 */
export async function readVerifier(
  db: IDBPDatabase,
): Promise<StoredVerifier | undefined> {
  const entry = await db.get('meta', 'verifier') as
    | { key: string; value: StoredVerifier }
    | undefined;
  return entry?.value;
}

/**
 * Write (or overwrite) the verifier blob in the `meta` store.
 */
export async function writeVerifier(
  db: IDBPDatabase,
  verifier: StoredVerifier,
): Promise<void> {
  await db.put('meta', { key: 'verifier', value: verifier });
}

// ─── Records ──────────────────────────────────────────────────────────────────

/**
 * Insert or replace a `StoredRecord` in the `records` store.
 *
 * The record object contains only `{ id, iv, ciphertext }` — no plaintext.
 */
export async function putRecord(db: IDBPDatabase, record: StoredRecord): Promise<void> {
  await db.put('records', record);
}

/**
 * Retrieve a single `StoredRecord` by its `id`.
 *
 * Returns `undefined` if the id does not exist in the store.
 */
export async function getRecord(
  db: IDBPDatabase,
  id: string,
): Promise<StoredRecord | undefined> {
  return db.get('records', id) as Promise<StoredRecord | undefined>;
}

/**
 * Return all `StoredRecord` entries from the `records` store.
 *
 * Order is unspecified here; the vault facade sorts by id before returning.
 */
export async function listRecords(db: IDBPDatabase): Promise<StoredRecord[]> {
  return db.getAll('records') as Promise<StoredRecord[]>;
}

/**
 * Delete a single record by its `id`. No-op if the id does not exist.
 */
export async function deleteRecord(db: IDBPDatabase, id: string): Promise<void> {
  await db.delete('records', id);
}

// ─── Database-level operations ────────────────────────────────────────────────

/**
 * Replace the whole vault in ONE transaction across `meta` and `records`:
 * clear old records, write the new salt and verifier, put every new record.
 * If any step fails the transaction aborts and the old vault is untouched.
 * Receives only encrypted blobs, never plaintext.
 */
export async function replaceVault(
  db: IDBPDatabase,
  next: { salt: Uint8Array; verifier: StoredVerifier; records: StoredRecord[] },
): Promise<void> {
  const tx = db.transaction(['meta', 'records'], 'readwrite');
  const meta = tx.objectStore('meta');
  const records = tx.objectStore('records');
  const writes: Promise<unknown>[] = [
    records.clear(),
    meta.put({ key: 'salt', value: next.salt }),
    meta.put({ key: 'verifier', value: next.verifier }),
  ];
  for (const record of next.records) {
    writes.push(records.put(record));
  }
  try {
    await Promise.all(writes);
    await tx.done;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // already finished or aborted
    }
    throw error;
  }
}

/**
 * Delete the entire vault database (used by the exorcise sequencing).
 *
 * After this call the database no longer exists; a subsequent `openDb` with
 * the same name would create a fresh empty database.
 */
export async function deleteDatabase(dbName: string): Promise<void> {
  await deleteDB(dbName);
}

// ─── Test-only helpers ────────────────────────────────────────────────────────

/**
 * Serialize the entire database to a `Uint8Array` of UTF-8 JSON bytes.
 *
 * This is a **test-only helper** used by property tests 5, 8, and 9 to scan
 * raw database contents for the 24-character plaintext marker. It is exported
 * directly from `storage.ts` but intentionally NOT re-exported from
 * `src/index.ts` (the public barrel) so ghost-app code cannot call it.
 *
 * `Uint8Array` values are encoded as Base64 strings so the JSON is lossless;
 * a 24-character alphanumeric marker cannot survive Base64 encoding of
 * arbitrary bytes and re-appear as itself, so presence of the marker in the
 * dump is conclusive evidence of an unencrypted field.
 */
export async function dumpDatabase(dbName: string): Promise<Uint8Array> {
  // Open the database at the current schema version. If the DB does not exist
  // yet this returns an empty-stores database (openDB creates it).
  const db = await openDb(dbName);

  try {
    const dump: Record<string, unknown[]> = {};

    for (const storeName of Array.from(db.objectStoreNames)) {
      const all = await db.getAll(storeName);
      dump[storeName] = all;
    }

    // Replacer: convert Uint8Array → base64 string so the dump is lossless.
    //
    // fake-indexeddb stores Uint8Array values as plain numeric-keyed objects
    // { "0": 4, "1": 4, ... } rather than preserving them as Uint8Array
    // instances. We detect that pattern (a plain object whose every own key is
    // a decimal index string with numeric values) and treat it as a byte array
    // so the base64 encoding still fires and the marker search works correctly.
    function uint8ArrayLike(v: unknown): v is Record<string, number> {
      if (typeof v !== 'object' || v === null || v instanceof Uint8Array) return false;
      const keys = Object.keys(v as object);
      if (keys.length === 0) return false;
      return keys.every((k, i) => k === String(i) && typeof (v as Record<string, unknown>)[k] === 'number');
    }

    function toBase64(bytes: Uint8Array | Record<string, number>): string {
      const len = bytes instanceof Uint8Array ? bytes.length : Object.keys(bytes).length;
      let binary = '';
      for (let i = 0; i < len; i++) {
        const byte = bytes instanceof Uint8Array ? bytes[i]! : (bytes as Record<string, number>)[String(i)]!;
        binary += String.fromCharCode(byte);
      }
      return btoa(binary);
    }

    const json = JSON.stringify(dump, (_key, value: unknown) => {
      if (value instanceof Uint8Array) {
        return { _t: 'u8', b64: toBase64(value) };
      }
      if (uint8ArrayLike(value)) {
        return { _t: 'u8', b64: toBase64(value as Record<string, number>) };
      }
      return value;
    });

    return new TextEncoder().encode(json);
  } finally {
    db.close();
  }
}
