/**
 * Exorcise sequencing — full vault wipe.
 *
 * This module isolates the wipe sequencing so it can be called from
 * `vault.ts` (and, later, from the React layer). The sequence:
 *
 *   1. Abort any in-flight export/import via the session AbortController (R4.4).
 *   2. Close the cached IndexedDB handle, if open, to release connections.
 *   3. Delete the entire vault database — records and salt (R4.1).
 *   4. Release every registered plaintext-record reference via the
 *      reference tracker (R4.2).
 *   5. Release every registered key reference via the reference tracker (R4.2).
 *   6. Set the session state to `exorcised` via the `setState` callback.
 *
 * Idempotent: if the context is already `exorcised`, this is a no-op —
 * no error, same end state (P4.2 idempotence).
 *
 * Requirements: 4.1, 4.2, 4.4
 */

import type { IDBPDatabase } from 'idb';
import { deleteDatabase } from './storage.js';
import { defaultTracker } from './testing/referenceTracker.js';
import type { VaultState } from './state/machine.js';

/**
 * The context the vault facade passes to `exorciseVault`.
 *
 * The facade constructs this from its mutable internal state; the function
 * mutates the context in place (clears the sets, nulls the abort controller
 * and db handle) and reports the final state via `setState`, which the
 * facade wires to its own state field.
 */
export interface ExorciseContext {
  /** Current state — checked for idempotence on entry. */
  state: VaultState;
  /** Name of the vault database to delete. */
  dbName: string;
  /** Cached db handle (may be null if the db was never opened). */
  db: IDBPDatabase | null;
  /** AbortController for an in-flight export/import, if any. */
  abortController: AbortController | null;
  /** All key references registered with the tracker. */
  registeredKeys: Set<CryptoKey>;
  /** All plaintext record references registered with the tracker. */
  registeredRecords: Set<unknown>;
  /** Callback the facade uses to record the terminal state. */
  setState(s: VaultState): void;
}

/**
 * Perform the full exorcise wipe sequence.
 *
 * Mutates `ctx` in place: aborts and nulls the abort controller, closes and
 * nulls the db handle, clears both registered sets, and calls
 * `ctx.setState('exorcised')`. Re-invocation on an already-exorcised context
 * returns immediately without error.
 *
 * @param ctx  The mutable exorcise context supplied by the vault facade.
 *
 * Requirements: 4.1, 4.2, 4.4
 */
export async function exorciseVault(ctx: ExorciseContext): Promise<void> {
  // Idempotent: already exorcised is a no-op (P4.2).
  if (ctx.state === 'exorcised') {
    return;
  }

  // Step 1: abort any in-flight export/import operation, then drop the
  // controller reference (R4.4). The aborted operation's promise rejects
  // upstream; the caller surfaces it as the generic VaultLockedError.
  if (ctx.abortController !== null) {
    ctx.abortController.abort();
    ctx.abortController = null;
  }

  // Step 2: close the cached database handle so the delete below is not
  // blocked by an open connection.
  if (ctx.db !== null) {
    ctx.db.close();
    ctx.db = null;
  }

  // Step 3: delete the entire database — every record and the salt go
  // with it (R4.1).
  await deleteDatabase(ctx.dbName);

  // Step 4: release every registered plaintext record reference via the
  // tracker, then drop them (R4.2).
  for (const ref of ctx.registeredRecords) {
    defaultTracker.release(ref);
  }
  ctx.registeredRecords.clear();

  // Step 5: release every registered key reference, then drop them (R4.2).
  for (const key of ctx.registeredKeys) {
    defaultTracker.release(key);
  }
  ctx.registeredKeys.clear();

  // Step 6: transition to the terminal exorcised state.
  ctx.state = 'exorcised';
  ctx.setState('exorcised');
}
