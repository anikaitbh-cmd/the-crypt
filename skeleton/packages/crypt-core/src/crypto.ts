/**
 * AES-GCM record encryption and decryption.
 *
 * Security properties guaranteed here:
 *   - Every encryption uses a fresh 96-bit (12-byte) IV via `crypto.getRandomValues`
 *     so the same plaintext encrypted twice produces distinct ciphertexts (Requirement 2.1, 2.2).
 *   - The record `id` is used as AES-GCM additional data, binding ciphertext to its
 *     id so a ciphertext cannot be transplanted to a different id slot (Requirement 2.3).
 *   - Any decryption failure — wrong key, auth-tag mismatch, JSON parse error, or
 *     any other exception — surfaces exclusively as `VaultLockedError` with the
 *     identical message. No partial plaintext is ever returned (Requirements 3.1, 3.3).
 */

import { VaultLockedError } from './errors.js';

/**
 * The encrypted form of a record as stored in IndexedDB and in the export
 * container. The `id` is stored in plaintext because it is the AES-GCM
 * additional data (AAD) binding — it must be known to verify the auth tag on
 * decryption, but it carries no user data.
 */
export interface SealedRecord {
  /** The record identifier; also the AES-GCM additional data. */
  id: string;
  /** 96-bit (12-byte) random IV, fresh for every encryption. */
  iv: Uint8Array;
  /** AES-GCM ciphertext + 128-bit auth tag of `JSON.stringify(record)`. */
  ciphertext: Uint8Array;
}

/**
 * Encrypt a JSON-serializable record under an AES-GCM-256 key.
 *
 * A fresh 96-bit IV is generated for each call, so encrypting the same record
 * twice yields different IVs and ciphertexts (Requirement 2.2). The record `id`
 * is passed as AES-GCM additional data so the ciphertext is cryptographically
 * bound to that id (Requirement 2.3).
 *
 * @param key     Non-extractable AES-GCM-256 key from `deriveKey`.
 * @param id      Record identifier (also AES-GCM AAD).
 * @param record  Any JSON-serializable value.
 * @returns       A `SealedRecord` containing the fresh IV and ciphertext.
 *
 * Requirements: 2.1, 2.2, 2.3
 */
export async function encryptRecord(
  key: CryptoKey,
  id: string,
  record: unknown,
): Promise<SealedRecord> {
  // Fresh 12-byte IV; NIST SP 800-38D recommends 96-bit IVs for AES-GCM.
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);

  const plaintext = new TextEncoder().encode(JSON.stringify(record));
  const additionalData = new TextEncoder().encode(id);

  const ciphertextBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    key,
    plaintext,
  );

  return {
    id,
    iv,
    ciphertext: new Uint8Array(ciphertextBuffer),
  };
}

/**
 * Decrypt a `SealedRecord` back to its original value.
 *
 * Any failure — AES-GCM authentication failure (wrong key, bit-flip,
 * truncation, wrong id as AAD), JSON parse error, or any other exception —
 * is caught and re-thrown as a fresh `VaultLockedError`. No error detail,
 * stack trace, or partial plaintext escapes this function (Requirements 3.1, 3.3).
 *
 * @param key     The same AES-GCM-256 key used for encryption.
 * @param sealed  The `SealedRecord` from storage or the import container.
 * @returns       The original record value (type `unknown`; callers cast).
 * @throws        `VaultLockedError` on any failure.
 *
 * Requirements: 2.1, 2.3, 3.1
 */
export async function decryptRecord(
  key: CryptoKey,
  sealed: SealedRecord,
): Promise<unknown> {
  try {
    const additionalData = new TextEncoder().encode(sealed.id);

    // Copy iv and ciphertext into plain-ArrayBuffer-backed views so TS 5.7's
    // generic Uint8Array<ArrayBufferLike> satisfies WebCrypto's BufferSource
    // constraint (same pattern used in keys.ts for the salt).
    const iv = new Uint8Array(sealed.iv);
    const ciphertext = new Uint8Array(sealed.ciphertext);

    const plaintextBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData },
      key,
      ciphertext,
    );

    // JSON.parse can throw; that is caught below and re-thrown as VaultLockedError.
    return JSON.parse(new TextDecoder().decode(plaintextBuffer)) as unknown;
  } catch {
    // All failure paths — auth-tag mismatch, wrong key, parse error, anything —
    // collapse to the identical generic error. No distinguishing detail leaks.
    throw new VaultLockedError();
  }
}

/**
 * Encrypt raw bytes with a caller-supplied IV and additional data (used by
 * the export container, where the header bytes are the AAD).
 */
export async function encryptPayload(
  key: CryptoKey,
  iv: Uint8Array,
  additionalData: Uint8Array,
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  const out = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: new Uint8Array(iv), additionalData: new Uint8Array(additionalData) },
    key,
    new Uint8Array(plaintext),
  );
  return new Uint8Array(out);
}

/** Inverse of `encryptPayload`. Any failure throws `VaultLockedError`. */
export async function decryptPayload(
  key: CryptoKey,
  iv: Uint8Array,
  additionalData: Uint8Array,
  ciphertext: Uint8Array,
): Promise<Uint8Array> {
  try {
    const out = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(iv), additionalData: new Uint8Array(additionalData) },
      key,
      new Uint8Array(ciphertext),
    );
    return new Uint8Array(out);
  } catch {
    throw new VaultLockedError();
  }
}
