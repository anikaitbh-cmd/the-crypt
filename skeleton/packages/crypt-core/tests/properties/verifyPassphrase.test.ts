/**
 * Property-based tests for `VaultHandle.verifyPassphrase`.
 *
 * **Feature: witness-app, Property 20: verifyPassphrase accepts the creating passphrase without side effects**
 * **Feature: witness-app, Property 21: verifyPassphrase rejects any other passphrase without side effects**
 * **Feature: witness-app, Property 22: verifyPassphrase on a missing vault returns false and creates nothing**
 *
 * `session.key` is internal to the vault, so it is observed through the
 * reference tracker: unlock registers exactly the session key, so an
 * identical set of live references means the key was neither replaced nor
 * dropped. A record written before the call must also still decrypt after it.
 */

import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openVault } from '../../src/vault.js';
import type { VaultHandle } from '../../src/vault.js';
import { dumpDatabase } from '../../src/storage.js';
import { defaultTracker } from '../../src/testing/referenceTracker.js';
import { arbPassphrase } from '../generators.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ITERATIONS = 1_000;

function freshDbName(): string {
  return `verify-passphrase-test-${crypto.randomUUID()}`;
}

/** Live tracker references, kept by wrapping the singleton's register/release. */
const liveRefs = new Map<unknown, number>();
const originalRegister = defaultTracker.register.bind(defaultTracker);
const originalRelease = defaultTracker.release.bind(defaultTracker);

beforeEach(() => {
  defaultTracker.reset();
  liveRefs.clear();
  defaultTracker.register = (ref, label) => {
    liveRefs.set(ref, (liveRefs.get(ref) ?? 0) + 1);
    originalRegister(ref, label);
  };
  defaultTracker.release = (ref) => {
    const count = liveRefs.get(ref) ?? 0;
    if (count <= 1) liveRefs.delete(ref);
    else liveRefs.set(ref, count - 1);
    originalRelease(ref);
  };
});

afterEach(() => {
  defaultTracker.register = originalRegister;
  defaultTracker.release = originalRelease;
  defaultTracker.reset();
  liveRefs.clear();
});

interface Snapshot {
  state: string;
  live: Array<[unknown, number]>;
  liveCount: number;
  stored: string;
}

async function snapshot(vault: VaultHandle, dbName: string): Promise<Snapshot> {
  return {
    state: vault.state,
    live: [...liveRefs.entries()],
    liveCount: defaultTracker.liveCount(),
    stored: Buffer.from(await dumpDatabase(dbName)).toString('base64'),
  };
}

type Mode = 'unlocked' | 'locked';

/** Create a vault with `passphrase`, store one record, and leave it in `mode`. */
async function createVault(
  dbName: string,
  passphrase: string,
  mode: Mode,
): Promise<{ vault: VaultHandle; recordId: string }> {
  const vault = openVault(dbName, { iterations: 1_000 });
  await vault.unlock(passphrase);
  const recordId = await vault.put({ note: 'kept' });
  if (mode === 'locked') vault.lock();
  return { vault, recordId };
}

const arbMode: fc.Arbitrary<Mode> = fc.constantFrom<Mode>('unlocked', 'locked');

/** Any text, including empty and non-ASCII. */
const arbAnyText: fc.Arbitrary<string> = fc.oneof(
  fc.constant(''),
  fc.string({ maxLength: 40 }),
  fc.fullUnicodeString({ maxLength: 40 }),
  fc.constantFrom('é', '日本語', '😀', 'Привет', 'a\u0301', '\u0000'),
);

/** Assert nothing observable changed, and the session key still works. */
async function expectUnchanged(
  vault: VaultHandle,
  dbName: string,
  before: Snapshot,
  mode: Mode,
  recordId: string,
): Promise<void> {
  const after = await snapshot(vault, dbName);
  expect(after.state).toBe(before.state);
  expect(after.live).toEqual(before.live);
  expect(after.liveCount).toBe(before.liveCount);
  expect(after.stored).toBe(before.stored);
  if (mode === 'unlocked') {
    // Session key is unchanged and still usable (also registers a plaintext
    // reference, so this check runs after the snapshot comparison).
    expect(await vault.get(recordId)).toMatchObject({ note: 'kept' });
  }
}

// ---------------------------------------------------------------------------
// Property 20
//
// **Validates: Requirements 14.9, 14.11, 14.8**
// ---------------------------------------------------------------------------

describe('Property 20 — verifyPassphrase accepts the creating passphrase without side effects', () => {
  it('resolves true and changes nothing, unlocked or locked', async () => {
    await fc.assert(
      fc.asyncProperty(arbPassphrase, arbMode, async (passphrase, mode) => {
        const dbName = freshDbName();
        const { vault, recordId } = await createVault(dbName, passphrase, mode);
        const before = await snapshot(vault, dbName);

        expect(await vault.verifyPassphrase(passphrase)).toBe(true);

        await expectUnchanged(vault, dbName, before, mode, recordId);
      }),
      { numRuns: ITERATIONS },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 21
//
// **Validates: Requirements 14.10, 14.11, 14.4, 14.8**
// ---------------------------------------------------------------------------

describe('Property 21 — verifyPassphrase rejects any other passphrase without side effects', () => {
  it('resolves false and changes nothing, unlocked or locked', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.tuple(arbPassphrase, arbAnyText).filter(([created, other]) => created !== other),
        arbMode,
        async ([created, other], mode) => {
          const dbName = freshDbName();
          const { vault, recordId } = await createVault(dbName, created, mode);
          const before = await snapshot(vault, dbName);

          expect(await vault.verifyPassphrase(other)).toBe(false);

          await expectUnchanged(vault, dbName, before, mode, recordId);
        },
      ),
      { numRuns: ITERATIONS },
    );
  });

  it('rejects the empty string and non-ASCII text explicitly', async () => {
    for (const other of ['', 'é', '日本語', '😀']) {
      const dbName = freshDbName();
      const { vault, recordId } = await createVault(dbName, 'correct horse', 'unlocked');
      const before = await snapshot(vault, dbName);
      expect(await vault.verifyPassphrase(other)).toBe(false);
      await expectUnchanged(vault, dbName, before, 'unlocked', recordId);
    }
  });
});

// ---------------------------------------------------------------------------
// Property 22
//
// **Validates: Requirements 14.4, 14.8**
// ---------------------------------------------------------------------------

describe('Property 22 — verifyPassphrase on a missing vault returns false and creates nothing', () => {
  it('resolves false, stores no salt or verifier, and leaves state unchanged', async () => {
    await fc.assert(
      fc.asyncProperty(arbAnyText, async (passphrase) => {
        const dbName = freshDbName();
        const vault = openVault(dbName, { iterations: 1_000 });
        const stateBefore = vault.state;
        const liveBefore = defaultTracker.liveCount();

        expect(await vault.verifyPassphrase(passphrase)).toBe(false);

        expect(vault.state).toBe(stateBefore);
        expect(defaultTracker.liveCount()).toBe(liveBefore);
        expect(liveRefs.size).toBe(0);

        const dump = JSON.parse(new TextDecoder().decode(await dumpDatabase(dbName))) as {
          meta?: Array<{ key: string }>;
          records?: unknown[];
        };
        // The meta store also holds a schema `version` row; only salt and
        // verifier would indicate a vault was created.
        const vaultKeys = (dump.meta ?? [])
          .map((entry) => entry.key)
          .filter((key) => key === 'salt' || key === 'verifier');
        expect(vaultKeys).toEqual([]);
        expect(dump.records ?? []).toEqual([]);
      }),
      { numRuns: ITERATIONS },
    );
  });
});
