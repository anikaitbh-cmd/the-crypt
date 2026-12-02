/**
 * Internal registry of cancellable in-flight operations (export) per vault
 * handle. Not part of the public API; used by `vault.ts` and
 * `exportImport.ts` only.
 *
 * All concurrent operations on one handle share a single AbortController,
 * stored on the session as `abortController`. `exorciseVault` aborts it as
 * its first step, which aborts every in-flight operation at once (R4.4).
 *
 * Requirements: 4.4
 */

import { VaultLockedError } from './errors.js';
import type { VaultHandle } from './vault.js';

/** Accessors the vault facade supplies for one handle. */
export interface OperationSlot {
  getController(): AbortController | null;
  setController(controller: AbortController | null): void;
  /** Release plaintext references previously registered by the vault. */
  releasePlaintext(values: readonly unknown[]): void;
}

/** A running cancellable operation. */
export interface Operation {
  readonly signal: AbortSignal;
  /** Throws the generic VaultLockedError if the operation was aborted. */
  check(): void;
  releasePlaintext(values: readonly unknown[]): void;
  /** Must be called exactly once, in a `finally`. */
  end(): void;
}

const slots = new WeakMap<VaultHandle, OperationSlot>();
const activeCounts = new WeakMap<AbortController, number>();

/** Called by `openVault` for every handle it creates. */
export function registerOperationSlot(handle: VaultHandle, slot: OperationSlot): void {
  slots.set(handle, slot);
}

/**
 * Begin an operation on `handle`. If the handle's controller was already
 * aborted (exorcise in progress), the returned operation is already aborted.
 *
 * @throws {VaultLockedError} The handle was not created by `openVault`.
 */
export function beginOperation(handle: VaultHandle): Operation {
  const slot = slots.get(handle);
  if (slot === undefined) {
    throw new VaultLockedError();
  }

  let controller = slot.getController();
  if (controller === null) {
    controller = new AbortController();
    slot.setController(controller);
  }
  const shared = controller;
  activeCounts.set(shared, (activeCounts.get(shared) ?? 0) + 1);

  let ended = false;
  return {
    signal: shared.signal,
    check(): void {
      if (shared.signal.aborted) {
        throw new VaultLockedError();
      }
    },
    releasePlaintext(values: readonly unknown[]): void {
      slot.releasePlaintext(values);
    },
    end(): void {
      if (ended) return;
      ended = true;
      const remaining = (activeCounts.get(shared) ?? 1) - 1;
      activeCounts.set(shared, remaining);
      if (remaining === 0 && slot.getController() === shared) {
        slot.setController(null);
      }
    },
  };
}

// ─── Internal test seam for put() ─────────────────────────────────────────────

/** Await points inside `VaultHandle.put` at which a test may pause. */
export type PutStage = 'start' | 'encrypted' | 'opening' | 'opened' | 'beforeWrite';

/** Every put stage, in the order `put` reaches them. */
export const PUT_STAGES: readonly PutStage[] = [
  'start',
  'encrypted',
  'opening',
  'opened',
  'beforeWrite',
];

type PutStageHook = (stage: PutStage) => Promise<void>;

let putStageHook: PutStageHook | null = null;

/**
 * @internal Test seam. Install a hook that `put` awaits at each stage, or
 * pass null to remove it. A no-op by default; never exported from the barrel.
 */
export function setPutStageHook(hook: PutStageHook | null): void {
  putStageHook = hook;
}

/** Called by `put` at each stage. Does nothing unless a hook is installed. */
export async function atPutStage(stage: PutStage): Promise<void> {
  if (putStageHook !== null) {
    await putStageHook(stage);
  }
}
