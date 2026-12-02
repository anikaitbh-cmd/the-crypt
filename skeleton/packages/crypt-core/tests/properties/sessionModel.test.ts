/**
 * Property 15: session state-machine model (QuickExit / disguise).
 *
 * Part A runs random action sequences against a real vault (fake-indexeddb)
 * and a plain-object reference model built from the `transitions` table.
 * Part B renders <Disguise> in jsdom and checks the decoy-first invariants.
 *
 * Written with React.createElement so the file can keep the `.ts` extension.
 *
 * **Feature: crypt-core, Property 15: Session state-machine model (QuickExit / disguise)**
 *
 * **Validates: Requirements 6.1, 6.2, 6.4, 6.6**
 */

import { createElement } from 'react';
import * as fc from 'fast-check';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { openVault } from '../../src/vault.js';
import type { VaultHandle, VaultState } from '../../src/vault.js';
import { transitions } from '../../src/state/machine.js';
import { VaultExorcisedError, VaultLockedError } from '../../src/errors.js';
import { defaultTracker } from '../../src/testing/referenceTracker.js';
import { Disguise } from '../../src/components/Disguise.js';
import { arbActionSeq, arbPassphrase, arbRecord } from '../generators.js';
import type { Action } from '../generators.js';

const ITERATIONS = 1_000;

function freshDbName(): string {
  return `session-model-${crypto.randomUUID()}`;
}

// ---------------------------------------------------------------------------
// Part A: vault reference model
// ---------------------------------------------------------------------------

type Outcome =
  | { ok: true; value: unknown }
  | { ok: false; error: 'locked' | 'exorcised' | 'other' };

function classify(err: unknown): 'locked' | 'exorcised' | 'other' {
  if (err instanceof VaultExorcisedError) return 'exorcised';
  if (err instanceof VaultLockedError) return 'locked';
  return 'other';
}

async function attempt(fn: () => unknown): Promise<Outcome> {
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    return { ok: false, error: classify(err) };
  }
}

/** Reference model: state plus stored records (as JSON strings, keyed by id). */
interface Model {
  state: VaultState;
  stored: Map<string, string>;
}

const includes = (list: readonly VaultState[], s: VaultState): boolean => list.includes(s);

/** Choose the id for a `get`: a stored id when the action's id length says so, else the random id. */
function chooseId(model: Model, action: { id: string }): string {
  const ids = [...model.stored.keys()];
  if (ids.length > 0 && action.id.length % 2 === 0) {
    return ids[(action.id.length / 2) % ids.length]!;
  }
  return action.id;
}

function modelError(state: VaultState): Outcome {
  return { ok: false, error: state === 'exorcised' ? 'exorcised' : 'locked' };
}

function stringifyOrUndefined(value: unknown): string | undefined {
  return value === undefined ? undefined : JSON.stringify(value);
}

describe('Property 15 — Session state-machine model', () => {
  it(
    'real vault matches the transition-table model for every action sequence',
    async () => {
      await fc.assert(
        fc.asyncProperty(arbActionSeq, arbPassphrase, async (actions: Action[], passphrase) => {
          defaultTracker.reset();
          const vault = openVault(freshDbName(), { iterations: ITERATIONS });
          const model: Model = { state: 'empty', stored: new Map() };

          for (const action of actions) {
            switch (action.type) {
              case 'unlock': {
                const actual = await attempt(() => vault.unlock(passphrase));
                if (model.state === 'exorcised') {
                  expect(actual).toEqual({ ok: false, error: 'exorcised' });
                } else if (includes(transitions.unlock.from, model.state)) {
                  expect(actual.ok).toBe(true);
                  model.state = transitions.unlock.to;
                } else {
                  // Already unlocked: the transition table rejects it.
                  expect(actual).toEqual({ ok: false, error: 'locked' });
                }
                break;
              }
              case 'get': {
                const id = chooseId(model, action);
                const actual = await attempt(() => vault.get(id));
                if (model.state !== 'unlocked') {
                  expect(actual).toEqual(modelError(model.state));
                } else {
                  expect(actual.ok).toBe(true);
                  if (actual.ok) {
                    expect(stringifyOrUndefined(actual.value)).toBe(model.stored.get(id));
                  }
                }
                break;
              }
              case 'put': {
                const actual = await attempt(() => vault.put(action.record));
                if (model.state !== 'unlocked') {
                  expect(actual).toEqual(modelError(model.state));
                } else {
                  expect(actual.ok).toBe(true);
                  if (actual.ok) {
                    const id = actual.value as string;
                    const given = action.record['id'];
                    if (typeof given === 'string' && given.length > 0) expect(id).toBe(given);
                    expect(typeof id).toBe('string');
                    expect(id.length).toBeGreaterThan(0);
                    model.stored.set(id, JSON.stringify({ ...action.record, id }));
                  }
                }
                break;
              }
              case 'quickExit': {
                vault.lock();
                if (includes(transitions.lock.from, model.state)) {
                  model.state = transitions.lock.to;
                }
                // R6.4: every key and plaintext reference is released.
                expect(defaultTracker.liveCount()).toBe(0);
                // Reads are refused immediately after quick exit.
                const probe = await attempt(() => vault.get('probe'));
                expect(probe).toEqual(modelError(model.state));
                break;
              }
              case 'exorcise': {
                const actual = await attempt(() => vault.exorcise());
                expect(actual.ok).toBe(true);
                if (includes(transitions.exorcise.from, model.state)) {
                  model.state = transitions.exorcise.to;
                }
                model.stored.clear();
                break;
              }
            }
            expect(vault.state).toBe(model.state);
          }

          vault.lock();
        }),
        { numRuns: 100 },
      );
    },
    600_000,
  );

  it(
    'a record put before quickExit is returned after unlocking again (vault preserved)',
    async () => {
      await fc.assert(
        fc.asyncProperty(arbRecord, arbPassphrase, async (record, passphrase) => {
          defaultTracker.reset();
          const vault = openVault(freshDbName(), { iterations: ITERATIONS });
          await vault.unlock(passphrase);
          const id = await vault.put(record);
          vault.lock();
          expect(defaultTracker.liveCount()).toBe(0);
          await expect(vault.get(id)).rejects.toBeInstanceOf(VaultLockedError);
          await vault.unlock(passphrase);
          const back = await vault.get(id);
          expect(JSON.stringify(back)).toBe(JSON.stringify({ ...record, id }));
          vault.lock();
        }),
        { numRuns: 100 },
      );
    },
    600_000,
  );
});

// ---------------------------------------------------------------------------
// Part B: Disguise render sequences (20 runs: each render + unlock is slow)
// ---------------------------------------------------------------------------

type UiStep = 'tap' | 'cancel' | 'wrong' | 'right' | 'esc';
type UiMode = 'decoy' | 'prompt' | 'unlocked';

const TITLE = 'Pocket Calculator';
const PASSPHRASE = 'correct horse';
const TAPS = 3;

const arbUiSteps: fc.Arbitrary<UiStep[]> = fc.array(
  fc.constantFrom<UiStep>('tap', 'tap', 'tap', 'cancel', 'wrong', 'right', 'esc'),
  { minLength: 1, maxLength: 15 },
);

function expectInvariants(mode: UiMode): void {
  expect(document.title).toBe(TITLE);
  if (mode === 'unlocked') {
    expect(screen.queryByTestId('real-app')).not.toBeNull();
    expect(screen.queryByTestId('decoy')).toBeNull();
  } else {
    expect(screen.queryByTestId('real-app')).toBeNull();
    expect(screen.queryByTestId('decoy')).not.toBeNull();
  }
  expect(screen.queryByRole('dialog') !== null).toBe(mode === 'prompt');
}

function enterPassphrase(value: string): void {
  const input = screen.getByLabelText('Code');
  fireEvent.change(input, { target: { value } });
  fireEvent.submit(input.closest('form')!);
}

describe('Property 15 — Disguise render sequences', () => {
  it(
    'decoy first, real app only after successful unlock, title always the decoy title',
    async () => {
      await fc.assert(
        fc.asyncProperty(arbUiSteps, async (steps) => {
          cleanup();
          document.title = 'something else';

          const vault: VaultHandle = openVault(freshDbName(), { iterations: ITERATIONS });
          await vault.unlock(PASSPHRASE);
          vault.lock();

          render(
            createElement(Disguise, {
              decoy: createElement('div', { 'data-testid': 'decoy' }, 'Calculator'),
              decoyTitle: TITLE,
              // Long window so real elapsed time never expires a partial gesture.
              gesture: { type: 'tap-sequence', taps: TAPS, withinMs: 600_000 },
              realApp: createElement('div', { 'data-testid': 'real-app' }, 'Real'),
              vault,
            }),
          );

          let mode: UiMode = 'decoy';
          let taps = 0;
          expectInvariants(mode); // first render is the decoy

          for (const step of steps) {
            if (step === 'tap' && mode !== 'unlocked') {
              fireEvent.pointerDown(screen.getByTestId('decoy'));
              if (mode === 'decoy') {
                taps += 1;
                if (taps === TAPS) {
                  taps = 0;
                  mode = 'prompt';
                }
              }
            } else if (step === 'cancel' && mode === 'prompt') {
              fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
              mode = 'decoy';
            } else if (step === 'wrong' && mode === 'prompt') {
              enterPassphrase('not the code');
              await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
              mode = 'decoy';
            } else if (step === 'right' && mode === 'prompt') {
              enterPassphrase(PASSPHRASE);
              await waitFor(() => expect(screen.queryByTestId('real-app')).not.toBeNull());
              mode = 'unlocked';
            } else if (step === 'esc') {
              fireEvent.keyDown(document.body, { key: 'Escape' });
              if (mode === 'unlocked') {
                mode = 'decoy';
                expect(vault.state).toBe('locked');
              }
            }
            expectInvariants(mode);
          }

          cleanup();
          vault.lock();
        }),
        { numRuns: 20 },
      );
    },
    600_000,
  );
});
