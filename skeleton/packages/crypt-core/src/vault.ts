/**
 * VaultHandle facade — the main public API of crypt-core.
 *
 * This module wires together the crypto layer, the storage layer, and the
 * session state machine into a single `VaultHandle` object returned by
 * `openVault(dbName)`. All public operations enforce state-machine guards
 * and delegate to the appropriate layer. Neither IndexedDB nor WebCrypto is
 * imported by calling apps — they interact with crypt-core exclusively
 * through this facade.
 *
 * Requirements: 3.1–3.4, 4.1–4.4, 6.6
 */

import type { IDBPDatabase } from 'idb';
import { VaultLockedError, VaultExorcisedError } from './errors.js';
import { generateSalt, deriveKey } from './keys.js';
import { encryptRecord, decryptRecord } from './crypto.js';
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
} from './storage.js';
import { defaultTracker } from './testing/referenceTracker.js';
import {
  applyTransition,
  isUnlocked,
  isExorcised,
} from './state/machine.js';
import type { SessionContext, VaultState } from './state/machine.js';
import { exorciseVault } from './exorcise.js';
import { registerOperationSlot, beginOperation, atPutStage } from './operations.js';
import type { ExorciseContext } from './exorcise.js';

// ─── Types ────────────────────────────────────────────────────────────────────

/** The opaque string identifier assigned to each record. Also the AES-GCM AAD. */
export type RecordId = string;

// Re-export VaultState for consumers
export type { VaultState };

/** The public interface every ghost app interacts with. */
export interface VaultHandle {
  /** Current lifecycle state of the vault. */
  readonly state: VaultState;

  /**
   * Unlock the vault with a passphrase.
   *
   * - If the vault is new (empty), generates a salt, creates a verifier,
   *   derives the key, and transitions to `unlocked`.
   * - If the vault exists (locked), reads the salt, derives the key, and
   *   verifies it against the stored verifier. Wrong passphrase or any
   *   decrypt failure → `VaultLockedError`; vault on disk is untouched.
   *
   * @throws {VaultLockedError}    Wrong passphrase or corrupted verifier.
   * @throws {VaultExorcisedError} Called after exorcise.
   */
  unlock(passphrase: string): Promise<void>;

  /**
   * Check a passphrase against the stored salt and verifier without
   * changing anything.
   *
   * Resolves `true` only if the passphrase decrypts the stored verifier to
   * the expected plaintext. Resolves `false` for a wrong passphrase, a
   * missing salt or verifier, or any derivation or decryption failure.
   * Never creates a vault, never writes, never changes `state` or
   * `session.key`, and registers nothing with the reference tracker.
   * Valid in every state except `exorcised`.
   *
   * @throws {VaultExorcisedError} Called after, or interrupted by, exorcise.
   */
  verifyPassphrase(passphrase: string): Promise<boolean>;

  /**
   * Encrypt and store a record. The record `id` is used if present in the
   * object; otherwise `crypto.randomUUID()` is assigned. Returns the id.
   *
   * @throws {VaultLockedError}    Vault is not unlocked.
   * @throws {VaultExorcisedError} Called after exorcise.
   */
  put(record: Record<string, unknown>): Promise<RecordId>;

  /**
   * Retrieve and decrypt a record by id.
   *
   * Returns `undefined` if the id does not exist. Any decrypt failure throws
   * `VaultLockedError`.
   *
   * @throws {VaultLockedError}    Vault is not unlocked or decrypt failed.
   * @throws {VaultExorcisedError} Called after exorcise.
   */
  get(id: RecordId): Promise<unknown>;

  /**
   * Retrieve and decrypt all records, sorted stably by id.
   *
   * Fail-closed: if any record fails to decrypt, all partial results are
   * discarded and `VaultLockedError` is thrown.
   *
   * @throws {VaultLockedError}    Vault is not unlocked or any decrypt failed.
   * @throws {VaultExorcisedError} Called after exorcise.
   */
  list(): Promise<Record<string, unknown>[]>;

  /**
   * Delete a record by id. No-op if the id does not exist.
   *
   * @throws {VaultLockedError}    Vault is not unlocked.
   * @throws {VaultExorcisedError} Called after exorcise.
   */
  delete(id: RecordId): Promise<void>;

  /**
   * Lock the vault synchronously (QuickExit path).
   *
   * Releases every registered key and plaintext reference via the tracker,
   * nulls the key, and transitions to `locked`. Does NOT touch IndexedDB —
   * safe to call from a keydown handler. No-op if already locked or exorcised.
   */
  lock(): void;

  /**
   * Full wipe: abort in-flight ops → delete database → release all references
   * → state `exorcised`. Every subsequent call throws `VaultExorcisedError`.
   * Idempotent — calling it again after exorcise is a no-op.
   */
  exorcise(): Promise<void>;
}

// ─── VERIFIER constant ────────────────────────────────────────────────────────

/**
 * The known plaintext value encrypted as the vault verifier.
 *
 * On first unlock (empty vault), `encryptRecord(key, 'verifier', VERIFIER_PLAINTEXT)`
 * is written to the meta store. On subsequent unlocks, decrypting this value
 * confirms the passphrase is correct without touching any real user record.
 */
export const VERIFIER_PLAINTEXT = 'vault-verifier';
export const VERIFIER_ID = 'verifier';

// ─── Internal vault state ─────────────────────────────────────────────────────

/**
 * The mutable internal state box held by one `VaultHandle` instance.
 * All fields are closed over in the returned object literal.
 */
interface VaultBox {
  session: SessionContext;
  /** Lazily-opened database handle. Null until first operation that needs it. */
  db: IDBPDatabase | null;
  /** All CryptoKey references registered with the tracker. */
  registeredKeys: Set<CryptoKey>;
  /** All plaintext record values registered with the tracker. */
  registeredPlaintext: Set<unknown>;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Open the database lazily, caching the handle on the box.
 * Returns the existing handle if already open.
 */
async function ensureDb(
  box: VaultBox,
  afterOpen?: () => Promise<void>,
): Promise<IDBPDatabase> {
  let db = box.db;
  if (db === null) {
    const opened = await openDb(box.session.dbName);
    // Exorcised while opening: opening recreated the deleted database, so
    // close and delete it again rather than leave it behind.
    if (isExorcised(box.session)) {
      opened.close();
      await deleteDatabase(box.session.dbName);
      throw new VaultExorcisedError();
    }
    box.db = opened;
    db = opened;
  }
  if (afterOpen !== undefined) {
    await afterOpen();
  }
  return db;
}

/**
 * Guard: throw the right error if the vault is not in the `unlocked` state.
 */
function requireUnlocked(box: VaultBox): void {
  if (isExorcised(box.session)) {
    throw new VaultExorcisedError();
  }
  if (!isUnlocked(box.session)) {
    throw new VaultLockedError();
  }
}

/**
 * Register a key with the tracker and record it on the box.
 */
function registerKey(box: VaultBox, key: CryptoKey): void {
  defaultTracker.register(key, 'key');
  box.registeredKeys.add(key);
}

/**
 * Register a plaintext record value with the tracker and record it on the box.
 */
function registerPlaintext(box: VaultBox, value: unknown): void {
  defaultTracker.register(value, 'plaintext');
  box.registeredPlaintext.add(value);
}

/**
 * Release and deregister a plaintext value. No-op if not in the set.
 */
function releasePlaintext(box: VaultBox, value: unknown): void {
  if (box.registeredPlaintext.has(value)) {
    defaultTracker.release(value);
    box.registeredPlaintext.delete(value);
  }
}

/**
 * Release every registered key and plaintext reference, then null the key
 * on the session context. Used by both `lock()` and `exorcise()`.
 */
function releaseAllRefs(box: VaultBox): void {
  for (const ref of box.registeredPlaintext) {
    defaultTracker.release(ref);
  }
  box.registeredPlaintext.clear();

  for (const key of box.registeredKeys) {
    defaultTracker.release(key);
  }
  box.registeredKeys.clear();

  box.session.key = null;
}

// ─── hasVault ─────────────────────────────────────────────────────────────────

/**
 * Report whether the named database already holds a vault (a stored salt).
 *
 * Read only: never writes a salt or verifier, never derives a key, and
 * never reads the verifier. The connection is closed before returning.
 *
 * Requirements: 3.1
 */
export async function hasVault(dbName: string): Promise<boolean> {
  const db = await openDb(dbName);
  try {
    return (await readSalt(db)) !== undefined;
  } finally {
    db.close();
  }
}

// ─── openVault ────────────────────────────────────────────────────────────────

/**
 * Options accepted by `openVault`.
 *
 * `iterations` defaults to 600,000 (production). It is exposed so the
 * unit-test suite can run PBKDF2 at a reduced count; ghost apps should
 * never override it.
 */
export interface OpenVaultOptions {
  /** PBKDF2 iteration count. Defaults to 600,000. */
  iterations?: number;
}

/**
 * Create a new `VaultHandle` for the named database.
 *
 * The database is opened lazily — no I/O on this call. Each ghost app passes
 * its own database name (e.g. `'witness-vault'`) so multiple apps on one
 * origin keep independent vaults.
 *
 * @param dbName  IndexedDB database name, e.g. `"witness-vault"`.
 * @param options Optional overrides (iteration count for tests).
 * @returns       A fresh `VaultHandle` in state `'empty'`.
 */
export function openVault(dbName: string, options: OpenVaultOptions = {}): VaultHandle {
  const iterations = options.iterations ?? 600_000;
  const box: VaultBox = {
    session: {
      state: 'empty',
      dbName,
      key: null,
      abortController: null,
    },
    db: null,
    registeredKeys: new Set(),
    registeredPlaintext: new Set(),
  };

  const handle: VaultHandle = {
    get state(): VaultState {
      return box.session.state;
    },

    // ── unlock ───────────────────────────────────────────────────────────────

    async unlock(passphrase: string): Promise<void> {
      // Terminal state: fail immediately.
      if (isExorcised(box.session)) {
        throw new VaultExorcisedError();
      }

      const db = await ensureDb(box);
      const existingSalt = await readSalt(db);

      if (existingSalt === undefined) {
        // ── New (empty) vault path ──────────────────────────────────────────
        // Generate a fresh salt, derive the key, create and store a verifier.
        const salt = generateSalt();
        await writeSalt(db, salt);

        const key = await deriveKey(passphrase, salt, iterations);

        // Encrypt the known verifier plaintext with the new key.
        const sealedVerifier = await encryptRecord(key, VERIFIER_ID, VERIFIER_PLAINTEXT);
        await writeVerifier(db, { iv: sealedVerifier.iv, ciphertext: sealedVerifier.ciphertext });

        // Register the key and transition to unlocked.
        registerKey(box, key);
        box.session.key = key;
        box.session = applyTransition(box.session, 'unlock');
      } else {
        // ── Existing (locked) vault path ────────────────────────────────────
        // Derive the key from the stored salt and validate it against the verifier.
        // Any failure must surface as VaultLockedError; vault must stay untouched.
        let key: CryptoKey;
        try {
          key = await deriveKey(passphrase, existingSalt, iterations);
        } catch {
          throw new VaultLockedError();
        }

        const storedVerifier = await readVerifier(db);
        if (storedVerifier === undefined) {
          // No verifier stored — treat as a corrupted vault.
          throw new VaultLockedError();
        }

        // Attempt decryption of the verifier. Any failure → VaultLockedError.
        try {
          await decryptRecord(key, {
            id: VERIFIER_ID,
            iv: storedVerifier.iv,
            ciphertext: storedVerifier.ciphertext,
          });
        } catch {
          // decryptRecord already throws VaultLockedError, but we re-wrap to be
          // absolutely sure no other error type leaks out.
          throw new VaultLockedError();
        }

        // Success: register key, transition to unlocked.
        registerKey(box, key);
        box.session.key = key;
        box.session = applyTransition(box.session, 'unlock');
      }
    },

    // ── verifyPassphrase ─────────────────────────────────────────────────────

    async verifyPassphrase(passphrase: string): Promise<boolean> {
      const assertNotExorcised = (): void => {
        if (isExorcised(box.session)) {
          throw new VaultExorcisedError();
        }
      };
      assertNotExorcised();

      const db = await ensureDb(box);
      assertNotExorcised();

      const salt = await readSalt(db);
      assertNotExorcised();
      if (salt === undefined) {
        return false;
      }

      const stored = await readVerifier(db);
      assertNotExorcised();
      if (stored === undefined) {
        return false;
      }

      // The derived key is local only: never assigned to the session and
      // never registered with the tracker. It goes out of scope on return.
      let key: CryptoKey | null = null;
      try {
        key = await deriveKey(passphrase, salt, iterations);
      } catch {
        assertNotExorcised();
        return false;
      }
      assertNotExorcised();

      let matches = false;
      try {
        const plaintext = await decryptRecord(key, {
          id: VERIFIER_ID,
          iv: stored.iv,
          ciphertext: stored.ciphertext,
        });
        matches = plaintext === VERIFIER_PLAINTEXT;
      } catch {
        matches = false;
      } finally {
        key = null;
      }
      assertNotExorcised();
      return matches;
    },

    // ── put ──────────────────────────────────────────────────────────────────

    async put(record: Record<string, unknown>): Promise<RecordId> {
      requireUnlocked(box);

      const key = box.session.key!;
      // Assign an id if the record does not carry one.
      const id: RecordId =
        typeof record['id'] === 'string' && record['id'].length > 0
          ? record['id']
          : crypto.randomUUID();

      const recordWithId: Record<string, unknown> = { ...record, id };

      // Join the shared abort controller so exorcise cancels this put even
      // before the session state flips to `exorcised`.
      const op = beginOperation(handle);
      const assertLive = (): void => {
        if (op.signal.aborted) throw new VaultExorcisedError();
        requireUnlocked(box);
        // A lock followed by a fresh unlock swaps the key: still interrupted.
        if (box.session.key !== key) throw new VaultLockedError();
      };

      registerPlaintext(box, recordWithId);
      try {
        await atPutStage('start');
        assertLive();
        const sealed = await encryptRecord(key, id, recordWithId);
        await atPutStage('encrypted');
        assertLive();
        // Encryption is complete: the plaintext is no longer needed in memory.
        releasePlaintext(box, recordWithId);

        await atPutStage('opening');
        assertLive();
        const db = await ensureDb(box, () => atPutStage('opened'));
        assertLive();
        await atPutStage('beforeWrite');
        assertLive();
        await putRecord(db, { id, iv: sealed.iv, ciphertext: sealed.ciphertext });
        return id;
      } catch (error) {
        if (op.signal.aborted || isExorcised(box.session)) {
          // Release our connection so exorcise's delete is not blocked, and
          // remove any database our open recreated after the delete.
          if (box.db !== null) {
            box.db.close();
            box.db = null;
          }
          try {
            await deleteDatabase(box.session.dbName);
          } catch {
            // exorcise performs the authoritative delete
          }
          throw new VaultExorcisedError();
        }
        if (!isUnlocked(box.session) || box.session.key !== key) {
          // Locked meanwhile: do not keep a connection opened after lock().
          if (!isUnlocked(box.session) && box.db !== null) {
            box.db.close();
            box.db = null;
          }
          throw new VaultLockedError();
        }
        throw error;
      } finally {
        releasePlaintext(box, recordWithId);
        op.end();
      }
    },

    // ── get ──────────────────────────────────────────────────────────────────

    async get(id: RecordId): Promise<unknown> {
      requireUnlocked(box);

      const db = await ensureDb(box);
      const stored = await getRecord(db, id);

      if (stored === undefined) {
        return undefined;
      }

      const key = box.session.key!;
      // decryptRecord throws VaultLockedError on any failure — that's correct.
      const plaintext = await decryptRecord(key, stored);

      // Locked or exorcised while awaiting: do not hand out or register it.
      requireUnlocked(box);

      // Register the returned plaintext reference.
      registerPlaintext(box, plaintext);

      return plaintext;
    },

    // ── list ─────────────────────────────────────────────────────────────────

    async list(): Promise<Record<string, unknown>[]> {
      requireUnlocked(box);

      const key = box.session.key!;
      const decrypted: Record<string, unknown>[] = [];

      // Decrypt each record fail-closed: if any record fails, or the vault
      // is locked/exorcised while we are awaiting, discard all partial
      // results and throw (Requirements 3.2, 4.2, 4.4).
      try {
        const db = await ensureDb(box);
        const storedRecords = await listRecords(db);
        for (const stored of storedRecords) {
          const plaintext = await decryptRecord(key, stored) as Record<string, unknown>;
          if (!isUnlocked(box.session)) {
            throw new VaultLockedError();
          }
          registerPlaintext(box, plaintext);
          decrypted.push(plaintext);
        }
        if (!isUnlocked(box.session)) {
          throw new VaultLockedError();
        }
      } catch {
        // Release any plaintext already registered in this operation.
        for (const pt of decrypted) {
          releasePlaintext(box, pt);
        }
        throw isExorcised(box.session) ? new VaultExorcisedError() : new VaultLockedError();
      }

      // Stable sort by id (lexicographic ascending).
      decrypted.sort((a, b) => {
        const aId = typeof a['id'] === 'string' ? a['id'] : '';
        const bId = typeof b['id'] === 'string' ? b['id'] : '';
        return aId < bId ? -1 : aId > bId ? 1 : 0;
      });

      return decrypted;
    },

    // ── delete ───────────────────────────────────────────────────────────────

    async delete(id: RecordId): Promise<void> {
      requireUnlocked(box);

      const db = await ensureDb(box);
      await deleteRecord(db, id);

      // If we have a registered plaintext reference with the matching id, release it.
      // We don't have a direct id→ref map, so scan the set.
      for (const ref of box.registeredPlaintext) {
        const rec = ref as Record<string, unknown>;
        if (typeof rec === 'object' && rec !== null && rec['id'] === id) {
          releasePlaintext(box, ref);
          break; // ids are unique; stop after the first match
        }
      }
    },

    // ── lock ─────────────────────────────────────────────────────────────────

    lock(): void {
      // No-op if not unlocked (must not throw from a keydown handler).
      if (!isUnlocked(box.session)) {
        return;
      }

      // Release every registered key and plaintext reference before dropping them.
      releaseAllRefs(box);

      // Close the cached database handle — lock() must not hold the only
      // open connection. ensureDb() reopens lazily on the next operation.
      // db.close() is synchronous, so lock() stays synchronous.
      if (box.db !== null) {
        box.db.close();
        box.db = null;
      }

      // Transition to locked (synchronous, no I/O).
      box.session = applyTransition(box.session, 'lock');
    },

    // ── exorcise ─────────────────────────────────────────────────────────────

    async exorcise(): Promise<void> {
      // Build the exorcise context from the current box state.
      // The ExorciseContext interface matches the task-spec shape: flat fields
      // and a setState callback so exorciseVault can update the facade's state.
      const exorciseCtx: ExorciseContext = {
        state: box.session.state,
        dbName: box.session.dbName,
        db: box.db,
        abortController: box.session.abortController,
        registeredKeys: box.registeredKeys,
        registeredRecords: box.registeredPlaintext,
        setState(s) {
          box.session.state = s;
          // Null out the key on the session context — the sets are already
          // cleared by exorciseVault, but the key slot lives on SessionContext.
          box.session.key = null;
          // Sync the db handle back (exorciseVault nulls ctx.db in-place but
          // that is a copy of box.db, so we update box.db here).
          box.db = null;
          // Sync the abortController back.
          box.session.abortController = null;
        },
      };

      await exorciseVault(exorciseCtx);
    },
  };

  registerOperationSlot(handle, {
    getController: () => box.session.abortController,
    setController(controller) {
      box.session.abortController = controller;
    },
    releasePlaintext(values) {
      for (const value of values) {
        releasePlaintext(box, value);
      }
    },
  });

  return handle;
}
