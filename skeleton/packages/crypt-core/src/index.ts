/**
 * crypt-core public API barrel.
 *
 * Re-exports are added here as each module lands. Ghost apps import exclusively
 * from this file (or from the "./testing" subpath) — they never import WebCrypto
 * or IndexedDB directly.
 *
 * Modules added in task order:
 *   2  — errors
 *   3  — keys, crypto
 *   5  — storage, vault
 *   7  — vault facade, state machine
 *   9  — exportFormat
 *  10  — Disguise, QuickExit, SessionProvider
 */

export { VaultLockedError, VaultExorcisedError, ImportConflictError } from './errors.js';
export { generateSalt, deriveKey } from './keys.js';
export { encryptRecord, decryptRecord } from './crypto.js';
export type { SealedRecord } from './crypto.js';
export {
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
} from './storage.js';
export type { StoredRecord } from './storage.js';
export { openVault } from './vault.js';
export type { VaultHandle, RecordId, VaultState, OpenVaultOptions } from './vault.js';
