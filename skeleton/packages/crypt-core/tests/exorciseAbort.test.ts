/**
 * Exorcise while an export is in flight (Requirement 4.4), and import abort
 * signal behaviour. Deterministic: `InternalExportOptions.onStage` gates and an injected,
 * manually settled key derivation interleave the exorcise. PBKDF2 <= 1,000.
 *
 * **Validates: Requirements 4.4, 4.1, 4.2, 4.3**
 */
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import * as fc from 'fast-check';
import { openVault } from '../src/vault.js';
import type { VaultHandle } from '../src/vault.js';
import { exportVault, exportVaultInternal, importVault } from '../src/exportImport.js';
import type { ExportStage } from '../src/exportInternals.js';
import { VaultLockedError, VaultExorcisedError } from '../src/errors.js';
import { deriveKey, generateSalt } from '../src/keys.js';
import { deferred } from './fixtures/deferred.js';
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

type InterruptPoint = ExportStage | 'derivePending';
const INTERRUPT_POINTS: readonly InterruptPoint[] = [
  'start',
  'listed',
  'derived',
  'encrypted',
  'derivePending',
];

let sharedKey: CryptoKey;

beforeAll(async () => {
  sharedKey = await deriveKey(PASS, generateSalt(), FAST.iterations);
});

/**
 * Run an export held at `point`, exorcise there, then release it.
 * `derivePending` holds the injected key derivation open; the other points
 * hold the export at the matching `onStage` gate. `finish` decides how a
 * pending derivation settles after the exorcise.
 */
async function exorciseAt(
  point: InterruptPoint,
  finish: 'resolve' | 'reject' = 'resolve',
): Promise<void> {
  const name = freshName();
  const vault = await unlockedVault(name);
  const reached = deferred();
  const gate = deferred();
  const derivation = deferred<CryptoKey>();

  const result = exportVaultInternal(vault, PASS, {
    iterations: FAST.iterations,
    deriveKey: () => {
      if (point === 'derivePending') {
        reached.resolve();
        return derivation.promise;
      }
      return Promise.resolve(sharedKey);
    },
    onStage: async (s) => {
      if (s === point) {
        reached.resolve();
        await gate.promise;
      }
    },
  }).then(
    (bytes) => ({ bytes }),
    (error: unknown) => ({ error }),
  );

  await reached.promise;
  await vault.exorcise();
  gate.resolve();
  if (finish === 'resolve') derivation.resolve(sharedKey);
  else derivation.reject(new Error('derivation failed'));

  const outcome = await result;
  expect('bytes' in outcome).toBe(false);
  const error = (outcome as { error: unknown }).error;
  expect(error).toBeInstanceOf(VaultLockedError);
  expect((error as Error).message).toBe('vault locked');
  await expectFullyExorcised(vault, name);
  await expect(vault.put({ id: 'later' })).rejects.toBeInstanceOf(VaultExorcisedError);
}

describe('exorcise during export (R4.4)', () => {
  beforeEach(() => {
    defaultTracker.reset();
  });

  it.each(INTERRUPT_POINTS)('aborts an export held at %s', async (point) => {
    await exorciseAt(point);
  });

  it('aborts with the generic error when the pending derivation fails', async () => {
    await exorciseAt('derivePending', 'reject');
  });

  it('aborts two concurrent exports on one handle', async () => {
    const name = freshName();
    const vault = await unlockedVault(name);
    // Both exports register on the shared controller synchronously, so the
    // exorcise below always runs while they are in flight.
    const settle = (p: Promise<Uint8Array>) =>
      p.then(
        () => 'bytes' as const,
        (e: unknown) => e,
      );
    const a = settle(exportVault(vault, PASS, FAST));
    const b = settle(exportVault(vault, PASS, FAST));
    await vault.exorcise();
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra).toBeInstanceOf(VaultLockedError);
    expect(rb).toBeInstanceOf(VaultLockedError);
    await expectFullyExorcised(vault, name);
  });

  it('aborts at any interruption point, leaking no references', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...INTERRUPT_POINTS), async (point) => {
        defaultTracker.reset();
        await exorciseAt(point);
      }),
      { numRuns: 100 },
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
    const bytes = await exportVault(vault, PASS, FAST);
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
