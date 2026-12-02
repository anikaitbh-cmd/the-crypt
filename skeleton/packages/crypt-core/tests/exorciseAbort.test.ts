/**
 * Exorcise while an export is in flight (Requirement 4.4), and import abort
 * signal behaviour. Low PBKDF2 iterations for the vault; deterministic gates
 * (`ExportOptions.onStage`) interleave the exorcise.
 *
 * **Validates: Requirements 4.4, 4.1, 4.2, 4.3**
 */
import { describe, it, expect, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { openVault } from '../src/vault.js';
import type { VaultHandle } from '../src/vault.js';
import { exportVault, importVault } from '../src/exportImport.js';
import type { ExportStage } from '../src/exportImport.js';
import { VaultLockedError, VaultExorcisedError } from '../src/errors.js';
import { defaultTracker } from '../src/testing/referenceTracker.js';
import { dumpRaw } from './fixtures/fakeIdb.js';

const FAST = { iterations: 1_000 };
const PASS = 'abort passphrase';

function freshName(): string {
  return `exorcise-abort-${crypto.randomUUID()}`;
}

async function unlockedVault(name: string, records = 3): Promise<VaultHandle> {
  const v = openVault(name, FAST);
  await v.unlock(PASS);
  for (let i = 0; i < records; i++) {
    await v.put({ id: `r${i}`, text: `record ${i}` });
  }
  return v;
}

async function dbNames(): Promise<string[]> {
  return (await indexedDB.databases()).map((d) => d.name ?? '');
}

async function expectFullyExorcised(vault: VaultHandle, name: string): Promise<void> {
  expect(vault.state).toBe('exorcised');
  expect(await dbNames()).not.toContain(name);
  await expect(vault.get('r0')).rejects.toBeInstanceOf(VaultExorcisedError);
  await expect(vault.list()).rejects.toBeInstanceOf(VaultExorcisedError);
  expect(defaultTracker.liveCount()).toBe(0);
}

/** Run an export that pauses at `stage`, exorcise there, then resume. */
async function exorciseAtStage(stage: ExportStage): Promise<void> {
  const name = freshName();
  const vault = await unlockedVault(name);
  let reached!: () => void;
  const reachedPromise = new Promise<void>((r) => (reached = r));
  let resume!: () => void;
  const gate = new Promise<void>((r) => (resume = r));

  const result = exportVault(vault, PASS, {
    iterations: 1_000,
    onStage: async (s) => {
      if (s === stage) {
        reached();
        await gate;
      }
    },
  }).then(
    (bytes) => ({ bytes }),
    (error: unknown) => ({ error }),
  );

  await reachedPromise;
  await vault.exorcise();
  resume();

  const outcome = await result;
  expect('bytes' in outcome).toBe(false);
  const error = (outcome as { error: unknown }).error;
  expect(error).toBeInstanceOf(VaultLockedError);
  expect((error as Error).message).toBe('vault locked');
  await expectFullyExorcised(vault, name);
}

describe('exorcise during export (R4.4)', () => {
  beforeEach(() => {
    defaultTracker.reset();
  });

  it.each(['start', 'listed', 'derived', 'encrypted'] as const)(
    'aborts an export paused at stage %s',
    async (stage) => {
      await exorciseAtStage(stage);
    },
  );

  it('aborts an export that is still deriving its key', async () => {
    const name = freshName();
    const vault = await unlockedVault(name);
    let reached!: () => void;
    const reachedPromise = new Promise<void>((r) => (reached = r));
    const result = exportVault(vault, PASS, {
      iterations: 200_000,
      onStage: async (s) => {
        if (s === 'listed') reached();
      },
    }).then(
      (bytes) => ({ bytes }),
      (error: unknown) => ({ error }),
    );
    await reachedPromise;
    await vault.exorcise();
    const outcome = await result;
    expect('bytes' in outcome).toBe(false);
    expect((outcome as { error: unknown }).error).toBeInstanceOf(VaultLockedError);
    await expectFullyExorcised(vault, name);
  });

  it('aborts two concurrent exports on one handle', async () => {
    const name = freshName();
    const vault = await unlockedVault(name);
    const settle = (p: Promise<Uint8Array>) =>
      p.then(
        () => 'bytes' as const,
        (e: unknown) => e,
      );
    const a = settle(exportVault(vault, PASS, { iterations: 100_000 }));
    const b = settle(exportVault(vault, PASS, { iterations: 100_000 }));
    await vault.exorcise();
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra).toBeInstanceOf(VaultLockedError);
    expect(rb).toBeInstanceOf(VaultLockedError);
    await expectFullyExorcised(vault, name);
  });

  it('aborts cleanly at random timings, leaking no references', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 5 }), async (ticks) => {
        defaultTracker.reset();
        const name = freshName();
        const vault = await unlockedVault(name);
        const result = exportVault(vault, PASS, { iterations: 150_000 }).then(
          () => 'bytes' as const,
          (e: unknown) => e,
        );
        for (let i = 0; i < ticks; i++) {
          await new Promise<void>((r) => setTimeout(r, 0));
        }
        await vault.exorcise();
        const outcome = await result;
        expect(outcome).toBeInstanceOf(VaultLockedError);
        await expectFullyExorcised(vault, name);
      }),
      { numRuns: 20 },
    );
  }, 60_000);

  it('exorcise with no export running still works and is idempotent', async () => {
    const name = freshName();
    const vault = await unlockedVault(name);
    await vault.exorcise();
    await vault.exorcise();
    await expectFullyExorcised(vault, name);
  });

  it('a completed export leaves the vault usable and the controller cleared', async () => {
    const name = freshName();
    const vault = await unlockedVault(name);
    const bytes = await exportVault(vault, PASS, { iterations: 1_000 });
    expect(bytes.length).toBeGreaterThan(0);
    await vault.exorcise();
    await expectFullyExorcised(vault, name);
  });
});

describe('importVault abort signal', () => {
  beforeEach(() => {
    defaultTracker.reset();
  });

  it('rejects with VaultLockedError for an already-aborted signal and leaves the destination unchanged', async () => {
    const src = await unlockedVault(freshName());
    const file = await exportVault(src, PASS, { iterations: 1_000 });

    const destName = freshName();
    const dest = await unlockedVault(destName, 1);
    dest.lock();
    const before = await dumpRaw(destName);

    const controller = new AbortController();
    controller.abort();
    await expect(
      importVault(destName, file, PASS, { confirmOverwrite: true, signal: controller.signal }),
    ).rejects.toBeInstanceOf(VaultLockedError);

    const after = await dumpRaw(destName);
    expect(Array.from(after)).toEqual(Array.from(before));
    await dest.exorcise();
    await src.exorcise();
  });
});
