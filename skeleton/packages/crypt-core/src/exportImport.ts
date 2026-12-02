/**
 * Encrypted vault export and import.
 *
 * Container: [header bytes: magic|version|len|header JSON] | salt (16) |
 * IV (12) | ciphertext. The header bytes are the AES-GCM additional data, so
 * any header tampering fails authentication.
 *
 * Every import failure before the destination is touched throws exactly
 * `VaultLockedError`. Requirements: 5.1–5.5, 3.3
 */

import { VaultLockedError, ImportConflictError } from './errors.js';
import { deriveKey, generateSalt } from './keys.js';
import { encryptRecord, encryptPayload, decryptPayload } from './crypto.js';
import { writeHeader, parseHeader, headerByteLength } from './exportFormat.js';
import { openDb, readSalt, replaceVault } from './storage.js';
import { openVault, VERIFIER_ID, VERIFIER_PLAINTEXT } from './vault.js';
import type { VaultHandle } from './vault.js';
import type { StoredRecord } from './storage.js';

const APP_NAME = 'crypt-core';
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const DEFAULT_ITERATIONS = 600_000;

export interface ExportOptions {
  /** PBKDF2 iteration count. Defaults to 600,000. Exposed for tests. */
  iterations?: number;
}

export interface ImportOptions {
  /** Required to replace an existing vault that has a different salt. */
  confirmOverwrite: boolean;
  /** Iteration count for the returned handle's unlock. Defaults to the file's. */
  iterations?: number;
}

/**
 * Export every record in an unlocked vault as one encrypted container.
 *
 * Note: VaultHandle exposes no abort hook yet, so an exorcise during export
 * is not actively cancelled here; `handle.list()` fails closed with
 * VaultLockedError/VaultExorcisedError if the vault is gone when it runs.
 *
 * @throws {VaultLockedError | VaultExorcisedError} Vault not unlocked.
 */
export async function exportVault(
  handle: VaultHandle,
  passphrase: string,
  options: ExportOptions = {},
): Promise<Uint8Array> {
  const iterations = options.iterations ?? DEFAULT_ITERATIONS;
  const records = await handle.list();

  const headerBytes = writeHeader({
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations,
    cipher: 'AES-GCM-256',
    app: APP_NAME,
    recordCount: records.length,
    createdAt: new Date().toISOString(),
  });

  const salt = generateSalt();
  const iv = new Uint8Array(IV_LENGTH);
  crypto.getRandomValues(iv);
  const key = await deriveKey(passphrase, salt, iterations);
  const plaintext = new TextEncoder().encode(JSON.stringify(records));
  const ciphertext = await encryptPayload(key, iv, headerBytes, plaintext);

  const out = new Uint8Array(headerBytes.length + SALT_LENGTH + IV_LENGTH + ciphertext.length);
  out.set(headerBytes, 0);
  out.set(salt, headerBytes.length);
  out.set(iv, headerBytes.length + SALT_LENGTH);
  out.set(ciphertext, headerBytes.length + SALT_LENGTH + IV_LENGTH);
  return out;
}

function isRecordArray(value: unknown): value is Array<Record<string, unknown> & { id: string }> {
  return (
    Array.isArray(value) &&
    value.every(
      (r) =>
        typeof r === 'object' &&
        r !== null &&
        !Array.isArray(r) &&
        typeof (r as Record<string, unknown>)['id'] === 'string',
    )
  );
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Decrypt the container fully in memory. Any failure → VaultLockedError. */
async function openContainer(
  file: Uint8Array,
  passphrase: string,
): Promise<{ salt: Uint8Array; iterations: number; key: CryptoKey; records: Array<Record<string, unknown> & { id: string }> }> {
  try {
    const header = parseHeader(file);
    const headerEnd = headerByteLength(file);
    if (file.length < headerEnd + SALT_LENGTH + IV_LENGTH + TAG_LENGTH) {
      throw new VaultLockedError();
    }
    const salt = file.slice(headerEnd, headerEnd + SALT_LENGTH);
    const iv = file.slice(headerEnd + SALT_LENGTH, headerEnd + SALT_LENGTH + IV_LENGTH);
    const ciphertext = file.slice(headerEnd + SALT_LENGTH + IV_LENGTH);
    const key = await deriveKey(passphrase, salt, header.iterations);
    const plaintext = await decryptPayload(key, iv, file.slice(0, headerEnd), ciphertext);
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plaintext));
    if (!isRecordArray(parsed) || parsed.length !== header.recordCount) {
      throw new VaultLockedError();
    }
    return { salt, iterations: header.iterations, key, records: parsed };
  } catch {
    throw new VaultLockedError();
  }
}

/**
 * Import an export container into `dbName`, replacing any existing vault
 * atomically. Returns an un-unlocked handle; the caller unlocks with the
 * passphrase.
 *
 * @throws {VaultLockedError}   Malformed, corrupted, or wrong passphrase.
 * @throws {ImportConflictError} Different-salt vault exists and
 *                               `confirmOverwrite` is not true.
 */
export async function importVault(
  dbName: string,
  file: Uint8Array,
  passphrase: string,
  opts: ImportOptions,
): Promise<VaultHandle> {
  // 1. Decrypt everything in memory; destination untouched on failure.
  const { salt, iterations, key, records } = await openContainer(file, passphrase);

  // 2–3. Conflict gate, then one-transaction replace.
  const db = await openDb(dbName);
  try {
    const existingSalt = await readSalt(db);
    if (existingSalt !== undefined && !bytesEqual(existingSalt, salt) && opts.confirmOverwrite !== true) {
      throw new ImportConflictError();
    }

    const verifier = await encryptRecord(key, VERIFIER_ID, VERIFIER_PLAINTEXT);
    const stored: StoredRecord[] = [];
    for (const record of records) {
      const sealed = await encryptRecord(key, record.id, record);
      stored.push({ id: sealed.id, iv: sealed.iv, ciphertext: sealed.ciphertext });
    }
    await replaceVault(db, {
      salt,
      verifier: { iv: verifier.iv, ciphertext: verifier.ciphertext },
      records: stored,
    });
  } finally {
    db.close();
  }

  // 4. Fresh handle; first unlock reads the imported salt and verifier.
  return openVault(dbName, { iterations: opts.iterations ?? iterations });
}
