/**
 * put() racing lock() and exorcise(). The internal put-stage seam pauses
 * `put` at each await boundary; a deferred releases it after the interruption,
 * so every interleaving is deterministic. PBKDF2 stays at 1,000 iterations.
 *
 * **Validates: Requirements 3.3, 4.1, 4.2, 4.4**
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fc from 'fast-check';
import { openVault } from '../src/vault.js';
import type { VaultHandle } from '../src/vault.js';
import { VaultLockedError, VaultExorcisedError } from '../src/errors.js';
import { setPutStageHook, PUT_STAGES } from '../src/operations.js';
import type { PutStage } from '../src/operations.js';
import { defaultTracker } from '../src/testing/referenceTracker.js';
import { deferred } from './fixtures/deferred.js';

const FAST = { iterations: 1_000 };
const PASS = 'put race passphrase';

type Interruption = 'lock' | 'exorcise';

function freshName(): string {
  return `put-race-${crypto.randomUUID()}`;
}

async function dbNames(): Promise<string[]> {
  return (await indexedDB.databases()).map((d) => d.name ?? '');
}

/** Pause `put` at `stage`, interrupt it, release it, and return how it settled. */
async function interruptedPut(
  vault: VaultHandle,
  stage: PutStage,
  how: Interruption,
): Promise<unknown> {
  const reached = deferred();
  const gate = deferred();
  setPutStageHook(async (s) => {
    if (s === stage) {
      reached.resolve();
      await gate.promise;
    }
  });
  const outcome = vault.put({ id: 'racer', text: 'secret' }).then(
    () => 'stored' as const,
    (error: unknown) => error,
  );
  await reached.promise;
  if (how === 'lock') {
    vault.lock();
  } else {
    await vault.exorcise();
  }
  gate.resolve();
  return outcome;
}

async function unlockedVault(name: string): Promise<VaultHandle> {
  const vault = openVault(name, FAST);
  await vault.unlock(PASS);
  return vault;
}

async function expectLockedAndNothingWritten(vault: VaultHandle): Promise<void> {
  expect(vault.state).toBe('locked');
  expect(defaultTracker.liveCount()).toBe(0);
  await vault.unlock(PASS);
  expect(await vault.get('racer')).toBeUndefined();
  expect(await vault.list()).toEqual([]);
  // Only the re-unlocked key is live; no plaintext leaked.
  expect(defaultTracker.liveCount()).toBe(1);
}

async function expectExorcisedAndGone(vault: VaultHandle, name: string): Promise<void> {
  expect(vault.state).toBe('exorcised');
  expect(await dbNames()).not.toContain(name);
  expect(defaultTracker.liveCount()).toBe(0);
  await expect(vault.put({ id: 'later' })).rejects.toBeInstanceOf(VaultExorcisedError);
  await expect(vault.get('racer')).rejects.toBeInstanceOf(VaultExorcisedError);
}

describe('put racing lock/exorcise', () => {
  beforeEach(() => {
    defaultTracker.reset();
  });
  afterEach(() => {
    setPutStageHook(null);
  });

  it('stores normally when nothing interrupts', async () => {
    const vault = await unlockedVault(freshName());
    setPutStageHook(async () => {});
    await expect(vault.put({ id: 'racer', text: 'x' })).resolves.toBe('racer');
    setPutStageHook(null);
    expect(await vault.get('racer')).toMatchObject({ text: 'x' });
    await vault.exorcise();
  });

  it('exorcise after encryption: rejects, database gone, tracker empty', async () => {
    const name = freshName();
    const vault = await unlockedVault(name);
    const outcome = await interruptedPut(vault, 'encrypted', 'exorcise');
    expect(outcome).toBeInstanceOf(VaultExorcisedError);
    await expectExorcisedAndGone(vault, name);
  });

  it('lock after encryption: rejects, nothing written, tracker back to key only', async () => {
    const vault = await unlockedVault(freshName());
    const outcome = await interruptedPut(vault, 'encrypted', 'lock');
    expect(outcome).toBeInstanceOf(VaultLockedError);
    await expectLockedAndNothingWritten(vault);
    await vault.exorcise();
  });

  it('exorcise before the database is fetched: database is not recreated', async () => {
    const name = freshName();
    const vault = await unlockedVault(name);
    const outcome = await interruptedPut(vault, 'opening', 'exorcise');
    expect(outcome).toBeInstanceOf(VaultExorcisedError);
    await expectExorcisedAndGone(vault, name);
  });

  it('exorcise right after the database opens: connection closed, database gone', async () => {
    const name = freshName();
    const vault = await unlockedVault(name);
    const outcome = await interruptedPut(vault, 'opened', 'exorcise');
    expect(outcome).toBeInstanceOf(VaultExorcisedError);
    await expectExorcisedAndGone(vault, name);
  });

  it('lock then re-unlock while put is paused still rejects the put', async () => {
    const vault = await unlockedVault(freshName());
    const reached = deferred();
    const gate = deferred();
    setPutStageHook(async (s) => {
      if (s === 'encrypted') {
        reached.resolve();
        await gate.promise;
      }
    });
    const outcome = vault.put({ id: 'racer', text: 'secret' }).then(
      () => 'stored' as const,
      (error: unknown) => error,
    );
    await reached.promise;
    vault.lock();
    await vault.unlock(PASS);
    gate.resolve();
    expect(await outcome).toBeInstanceOf(VaultLockedError);
    expect(await vault.get('racer')).toBeUndefined();
    await vault.exorcise();
  });

  it('property: no stage and no interruption lets put persist or leak', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: PUT_STAGES.length - 1 }),
        fc.constantFrom<Interruption>('lock', 'exorcise'),
        async (stageIndex, how) => {
          defaultTracker.reset();
          const name = freshName();
          const vault = await unlockedVault(name);
          const outcome = await interruptedPut(vault, PUT_STAGES[stageIndex]!, how);
          setPutStageHook(null);
          if (how === 'lock') {
            expect(outcome).toBeInstanceOf(VaultLockedError);
            await expectLockedAndNothingWritten(vault);
            await vault.exorcise();
          } else {
            expect(outcome).toBeInstanceOf(VaultExorcisedError);
            await expectExorcisedAndGone(vault, name);
          }
        },
      ),
      { numRuns: 100 },
    );
  }, 60_000);
});
