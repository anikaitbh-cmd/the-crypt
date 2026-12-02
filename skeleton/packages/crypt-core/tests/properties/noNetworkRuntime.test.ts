/**
 * Property 16: runtime no-network.
 *
 * Part A: 100 random action sequences (the Property 15 generator) against a
 * real vault, followed by an export and an import into a second database.
 * Part B: 25 <Disguise> render cycles (gesture, unlock, Escape). Part B runs
 * fewer times because each render and unlock is slow.
 *
 * Every network API is replaced with a counting stub that throws. After each
 * run the stub call count must be zero.
 *
 * Written with React.createElement so the file can keep the `.ts` extension.
 *
 * **Validates: Requirements 7.1, 7.2**
 */

// **Feature: crypt-core, Property 16: Runtime no-network**

import { createElement } from 'react';
import * as fc from 'fast-check';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { openVault } from '../../src/vault.js';
import type { VaultHandle } from '../../src/vault.js';
import { exportVault, importVault } from '../../src/exportImport.js';
import { VaultExorcisedError, VaultLockedError } from '../../src/errors.js';
import { Disguise } from '../../src/components/Disguise.js';
import { arbActionSeq, arbPassphrase, arbRecord } from '../generators.js';
import type { Action } from '../generators.js';
import { installNetworkStubs } from '../fixtures/jsdomNetwork.js';
import type { NetworkStubs } from '../fixtures/jsdomNetwork.js';

const ITERATIONS = 1_000;

let stubs: NetworkStubs;

beforeAll(() => {
  stubs = installNetworkStubs();
});

afterAll(() => {
  stubs.restore();
});

function freshDbName(): string {
  return `no-network-${crypto.randomUUID()}`;
}

/** Run `fn`, ignoring the two expected vault errors. Any other error is rethrown. */
async function ignoreExpected(fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof VaultLockedError || err instanceof VaultExorcisedError) return;
    throw err;
  }
}

function expectNoNetworkCalls(): void {
  expect(stubs.callCount(), `network calls: ${JSON.stringify(stubs.calls())}`).toBe(0);
}

async function runAction(vault: VaultHandle, action: Action, passphrase: string): Promise<void> {
  switch (action.type) {
    case 'unlock':
      await ignoreExpected(() => vault.unlock(passphrase));
      break;
    case 'get':
      await ignoreExpected(() => vault.get(action.id));
      break;
    case 'put':
      await ignoreExpected(() => vault.put(action.record));
      break;
    case 'quickExit':
      vault.lock();
      break;
    case 'exorcise':
      await ignoreExpected(() => vault.exorcise());
      break;
  }
}

describe('Property 16 — Runtime no-network', () => {
  it(
    'action sequences, export and import make zero network calls (100 runs)',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          arbActionSeq,
          arbPassphrase,
          arbRecord,
          async (actions: Action[], passphrase, extraRecord) => {
            stubs.reset();
            const vault = openVault(freshDbName(), { iterations: ITERATIONS });
            const second = openVault(freshDbName(), { iterations: ITERATIONS });
            try {
              for (const action of actions) {
                await runAction(vault, action, passphrase);
              }

              // Export after puts, then import into a second database.
              await ignoreExpected(async () => {
                if (vault.state !== 'unlocked') await vault.unlock(passphrase);
                await vault.put(extraRecord);
                const file = await exportVault(vault, passphrase, { iterations: ITERATIONS });
                const imported = await importVault(freshDbName(), file, passphrase, {
                  confirmOverwrite: true,
                  iterations: ITERATIONS,
                });
                try {
                  await imported.unlock(passphrase);
                  await imported.list();
                } finally {
                  imported.lock();
                  await imported.exorcise();
                }
              });
            } finally {
              vault.lock();
              second.lock();
              await ignoreExpected(() => vault.exorcise());
              await ignoreExpected(() => second.exorcise());
            }
            expectNoNetworkCalls();
          },
        ),
        { numRuns: 100 },
      );
    },
    900_000,
  );
});

// ---------------------------------------------------------------------------
// Part B: Disguise render cycle (25 runs)
// ---------------------------------------------------------------------------

const TITLE = 'Pocket Calculator';
const TAPS = 3;
// Text inputs strip newlines, so the UI cycle uses printable passphrases.
const arbTypedPassphrase = fc.string({ minLength: 1, maxLength: 24 }).filter((s) => s.trim().length > 0 && !/[\r\n]/.test(s));

function enterPassphrase(value: string): void {
  const input = screen.getByLabelText('Code');
  fireEvent.change(input, { target: { value } });
  fireEvent.submit(input.closest('form')!);
}

describe('Property 16 — Disguise render cycle', () => {
  it(
    'gesture, unlock and Escape make zero network calls (25 runs)',
    async () => {
      await fc.assert(
        fc.asyncProperty(arbTypedPassphrase, async (passphrase) => {
          cleanup();
          stubs.reset();
          const vault = openVault(freshDbName(), { iterations: ITERATIONS });
          try {
            await vault.unlock(passphrase);
            vault.lock();

            render(
              createElement(Disguise, {
                decoy: createElement('div', { 'data-testid': 'decoy' }, 'Calculator'),
                decoyTitle: TITLE,
                gesture: { type: 'tap-sequence', taps: TAPS, withinMs: 600_000 },
                realApp: createElement('div', { 'data-testid': 'real-app' }, 'Real'),
                vault,
              }),
            );

            for (let i = 0; i < TAPS; i++) {
              fireEvent.pointerDown(screen.getByTestId('decoy'));
            }
            enterPassphrase(passphrase);
            await waitFor(() => expect(screen.queryByTestId('real-app')).not.toBeNull());
            fireEvent.keyDown(document.body, { key: 'Escape' });
            expect(screen.queryByTestId('real-app')).toBeNull();
          } finally {
            cleanup();
            vault.lock();
            await ignoreExpected(() => vault.exorcise());
          }
          expectNoNetworkCalls();
        }),
        { numRuns: 25 },
      );
    },
    600_000,
  );
});
