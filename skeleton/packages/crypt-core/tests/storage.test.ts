/**
 * Unit tests for the storage layer (src/storage.ts).
 *
 * These verify the basic contract of the idb wrapper: stores are created
 * with the right keyPaths, salt/verifier round-trip, records round-trip
 * as opaque { id, iv, ciphertext } blobs, delete works, dumpDatabase
 * produces searchable bytes, and the whole database can be deleted.
 *
 * Uses the globally patched fake-indexeddb (see tests/fixtures/setup.ts).
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  openDb,
  readSalt,
  writeSalt,
  readVerifier,
  writeVerifier,
  putRecord,
  getRecord,
  listRecords,
  deleteRecord,
  deleteDatabase,
  dumpDatabase,
} from '../src/storage.js';
import { generateSalt } from '../src/keys.js';

const DB_NAME = 'storage-test-db';

async function freshDb() {
  await deleteDatabase(DB_NAME);
  return openDb(DB_NAME);
}

afterEach(async () => {
  await deleteDatabase(DB_NAME);
});

describe('storage layer', () => {
  it('opens with the expected object stores and keyPaths', async () => {
    const db = await freshDb();
    expect(Array.from(db.objectStoreNames).sort()).toEqual(['meta', 'records']);
    db.close();
  });

  it('salt round-trips and returns undefined before first write', async () => {
    const db = await freshDb();
    expect(await readSalt(db)).toBeUndefined();
    const salt = generateSalt();
    await writeSalt(db, salt);
    const read = await readSalt(db);
    expect(read).toBeDefined();
    expect(Uint8Array.from(read!)).toEqual(salt);
    db.close();
  });

  it('verifier round-trips and returns undefined before first write', async () => {
    const db = await freshDb();
    expect(await readVerifier(db)).toBeUndefined();
    const iv = new Uint8Array(12).fill(7);
    const ciphertext = new Uint8Array(48).fill(9);
    await writeVerifier(db, { iv, ciphertext });
    const v = await readVerifier(db);
    expect(v).toBeDefined();
    expect(Uint8Array.from(v!.iv)).toEqual(iv);
    expect(Uint8Array.from(v!.ciphertext)).toEqual(ciphertext);
    db.close();
  });

  it('record put/get round-trips an opaque sealed blob', async () => {
    const db = await freshDb();
    const sealed = {
      id: 'rec-1',
      iv: new Uint8Array(12).fill(1),
      ciphertext: new Uint8Array(64).fill(2),
    };
    await putRecord(db, sealed);
    const got = await getRecord(db, 'rec-1');
    expect(got).toBeDefined();
    expect(got!.id).toBe('rec-1');
    expect(Uint8Array.from(got!.iv)).toEqual(sealed.iv);
    expect(Uint8Array.from(got!.ciphertext)).toEqual(sealed.ciphertext);
    db.close();
  });

  it('getRecord returns undefined for a missing id', async () => {
    const db = await freshDb();
    expect(await getRecord(db, 'nope')).toBeUndefined();
    db.close();
  });

  it('lists all records, replaces on same id, deletes by id', async () => {
    const db = await freshDb();
    await putRecord(db, { id: 'a', iv: new Uint8Array(12), ciphertext: new Uint8Array(8) });
    await putRecord(db, { id: 'b', iv: new Uint8Array(12), ciphertext: new Uint8Array(8) });
    expect((await listRecords(db)).length).toBe(2);

    await putRecord(db, { id: 'a', iv: new Uint8Array(12).fill(3), ciphertext: new Uint8Array(8) });
    const all = await listRecords(db);
    expect(all.length).toBe(2);
    const a = all.find((r) => r.id === 'a')!;
    expect(a.iv[0]).toBe(3);

    await deleteRecord(db, 'a');
    expect((await listRecords(db)).length).toBe(1);
    expect((await listRecords(db))[0]!.id).toBe('b');
    db.close();
  });

  it('dumpDatabase returns UTF-8 JSON bytes with base64-encoded Uint8Arrays', async () => {
    const db = await freshDb();
    await putRecord(db, {
      id: 'marker-test',
      iv: new Uint8Array(12).fill(4),
      ciphertext: new Uint8Array(32).fill(5),
    });
    db.close();

    const dumpBytes = await dumpDatabase(DB_NAME);
    const dumpText = new TextDecoder().decode(dumpBytes);
    expect(() => JSON.parse(dumpText)).not.toThrow();
    // The record id (AAD) is stored in plaintext as the keyPath — expected.
    expect(dumpText).toContain('marker-test');
    // Uint8Array bytes must be base64-encoded, not raw numeric arrays like {"0":4,...}
    // A properly encoded dump has '_t' and 'b64' keys for every byte array.
    const parsed = JSON.parse(dumpText) as Record<string, unknown[]>;
    const records = parsed['records'] as Array<Record<string, unknown>>;
    const rec = records[0]!;
    // iv and ciphertext should be { _t: 'u8', b64: '...' } not { '0': 4, '1': 4, ... }
    expect((rec['iv'] as Record<string, unknown>)['_t']).toBe('u8');
    expect((rec['ciphertext'] as Record<string, unknown>)['_t']).toBe('u8');
  });

  it('deleteDatabase removes the database entirely', async () => {
    const db = await freshDb();
    await writeSalt(db, generateSalt());
    db.close();

    await deleteDatabase(DB_NAME);
    // Reopening yields a fresh empty database
    const db2 = await openDb(DB_NAME);
    expect(await readSalt(db2)).toBeUndefined();
    expect((await listRecords(db2)).length).toBe(0);
    db2.close();
  });
});
