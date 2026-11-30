/**
 * Session state machine for crypt-core.
 *
 * This module defines the vault's lifecycle states and the pure transition
 * logic that governs them. It has zero side effects — no IndexedDB access, no
 * key derivation, no network. The vault facade (`vault.ts`) owns all side
 * effects; it calls these helpers to enforce the state contract.
 *
 * The same `transitions` table is used as the reference model in Property 15
 * (session state-machine model).
 *
 * State diagram:
 *   [*] → empty      (openVault)
 *   empty → unlocked (unlock: creates salt + verifier)
 *   empty → exorcised (exorcise)
 *   unlocked → locked   (lock / QuickExit)
 *   locked → unlocked   (unlock)
 *   unlocked → exorcised (exorcise)
 *   locked → exorcised  (exorcise)
 *   exorcised → (terminal; every op throws VaultExorcisedError)
 */

import { VaultExorcisedError, VaultLockedError } from '../errors.js';

// ---------------------------------------------------------------------------
// State type
// ---------------------------------------------------------------------------

/** The four lifecycle states of a vault session. */
export type VaultState = 'empty' | 'locked' | 'unlocked' | 'exorcised';

// ---------------------------------------------------------------------------
// Session context
// ---------------------------------------------------------------------------

/**
 * Mutable session context held by the vault facade.
 *
 * - `key` is null when the vault is locked or exorcised; non-null only while
 *   unlocked. Because the key is non-extractable, dropping this reference is
 *   the only way to "release" it from JS (design decision: reference dropping,
 *   not zeroing).
 * - `abortController` is non-null only during an in-flight export/import.
 *   `exorcise()` aborts it before proceeding with the wipe.
 */
export interface SessionContext {
  state: VaultState;
  dbName: string;
  key: CryptoKey | null;
  abortController: AbortController | null;
}

// ---------------------------------------------------------------------------
// Transition table (plain object — also the P15 reference model)
// ---------------------------------------------------------------------------

/**
 * The authoritative transition table.
 *
 * Each entry declares which states a transition is allowed *from* and which
 * state it moves to. The `exorcise` transition is intentionally absent from
 * the `exorcised` source states — `canExorcise` returns false for that state,
 * and `applyTransition` enforces it by checking `isExorcised` first.
 *
 * Used as the reference model in Property 15.
 */
export const transitions = {
  unlock: { from: ['empty', 'locked'] as const, to: 'unlocked' as const },
  lock: { from: ['unlocked'] as const, to: 'locked' as const },
  exorcise: {
    from: ['empty', 'locked', 'unlocked'] as const,
    to: 'exorcised' as const,
  },
} as const;

// ---------------------------------------------------------------------------
// Transition guard helpers (pure — no side effects)
// ---------------------------------------------------------------------------

/**
 * Returns true if `unlock` is allowed from the current state
 * (`empty` or `locked` → `unlocked`).
 */
export function canUnlock(ctx: SessionContext): boolean {
  return (transitions.unlock.from as readonly VaultState[]).includes(ctx.state);
}

/**
 * Returns true if `lock` is allowed from the current state
 * (`unlocked` → `locked`).
 */
export function canLock(ctx: SessionContext): boolean {
  return (transitions.lock.from as readonly VaultState[]).includes(ctx.state);
}

/**
 * Returns true if `exorcise` is allowed from the current state
 * (any non-`exorcised` state).
 */
export function canExorcise(ctx: SessionContext): boolean {
  return (transitions.exorcise.from as readonly VaultState[]).includes(
    ctx.state,
  );
}

/** Returns true if the vault has been exorcised (terminal state). */
export function isExorcised(ctx: SessionContext): boolean {
  return ctx.state === 'exorcised';
}

/** Returns true if the vault is currently unlocked. */
export function isUnlocked(ctx: SessionContext): boolean {
  return ctx.state === 'unlocked';
}

// ---------------------------------------------------------------------------
// applyTransition
// ---------------------------------------------------------------------------

/**
 * Apply a named transition to `ctx` and return a **new** `SessionContext` with
 * the updated state.
 *
 * This function is purely structural — it updates `state` and nothing else.
 * The vault facade is responsible for performing the associated side effects
 * (key derivation, IndexedDB writes, reference-tracker calls, etc.) before or
 * after calling this function.
 *
 * @throws {VaultExorcisedError} If `ctx.state` is already `'exorcised'`.
 * @throws {VaultLockedError}    If the transition is not allowed from
 *                               `ctx.state` (e.g. calling `lock` while
 *                               already locked).
 *
 * Requirements: 3.1 (fail-closed), 4.3 (post-exorcise throws)
 */
export function applyTransition(
  ctx: SessionContext,
  action: keyof typeof transitions,
): SessionContext {
  // Terminal state check takes priority.
  if (isExorcised(ctx)) {
    throw new VaultExorcisedError();
  }

  const rule = transitions[action];
  if (!(rule.from as readonly VaultState[]).includes(ctx.state)) {
    throw new VaultLockedError();
  }

  return { ...ctx, state: rule.to };
}
