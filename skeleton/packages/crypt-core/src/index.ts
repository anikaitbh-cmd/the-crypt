/**
 * crypt-core public API barrel.
 *
 * Ghost apps import exclusively from this file. They never touch WebCrypto or
 * IndexedDB directly, so the storage layer (openDb, putRecord, ...) is
 * deliberately NOT exported: it would let an app bypass encryption.
 * The reference tracker lives on the "@crypt/core/testing" subpath only.
 */

// Errors
export { VaultLockedError, VaultExorcisedError, ImportConflictError } from './errors.js';

// Keys and record crypto
export { generateSalt, deriveKey } from './keys.js';
export { encryptRecord, decryptRecord } from './crypto.js';
export type { SealedRecord } from './crypto.js';

// Vault
export { openVault, hasVault } from './vault.js';
export type { VaultHandle, VaultState, RecordId, OpenVaultOptions } from './vault.js';

// Export / import
export { writeHeader, parseHeader } from './exportFormat.js';
export type { ExportHeader } from './exportFormat.js';
export { exportVault, importVault } from './exportImport.js';
export type { ExportOptions, ImportOptions } from './exportImport.js';

// Hash chain
export { computeEntryHash, verifyChain, GENESIS_HASH } from './hashChain.js';
export type { EntryContent, ChainEntry } from './hashChain.js';

// Components and hooks
export { Disguise } from './components/Disguise.js';
export type { DisguiseProps } from './components/Disguise.js';
export { QuickExit } from './components/QuickExit.js';
export type { QuickExitProps } from './components/QuickExit.js';
export { SessionProvider, useVault, useVaultState } from './components/SessionProvider.js';
export type { GestureConfig } from './components/gesture.js';
