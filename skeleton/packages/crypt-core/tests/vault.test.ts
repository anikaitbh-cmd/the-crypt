/**
 * Unit tests for the vault facade (src/vault.ts).
 *
 * Covers the VaultHandle lifecycle: unlock (new + existing vault), wrong
 * passphrase, put/get/list/delete round-trips, lock (QuickExit path) and
 * exorcise (full wipe, post-exorcise errors, reference tracker).
 *
 * PBKDF2 at 600k iterations takes ~1s per call in jsdom and would make
 * this suite impractically slow. We use `openVault(name, { iterations: 1_000 })`
 * which exercises the exact same code path with a reduced iteration count.
 * The property tests in keys.test.ts exercise real 600k-iteration derivation.
 *
 * IMPORTANT: Each test must call vault.exorcise() (or at least ensure it is
 * done in afterEach) before the afterEach cleanup runs, because deleteDatabase
 * blocks waiting for all open IDBPDatabase connections to close. The vault
 * holds a lazily-opened, cached handle; exorcise() closes and deletes the db.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { openVault } from '../src/vault.js';
import type { VaultHandle } from '../src/vault.js';
import { VaultLockedError, VaultExorcisedError } from '../src/errors.js';
import { defaultTracker } from '../src/testing/referenceTracker.js';

const PASS = 'correct horse battery staple';
const FAST = { iterations: 1_000 };

let vaults: VaultHandle[] = [];

/** Create a fresh vault on a unique database name, tracking it for cleanup. */
let counter = 0;
function freshVault(): VaultHandle {
  counter += 1;
  const v = openVault(`vault-unit-${counter}`, FAST);
  vaults.push(v);
  return v;
}

beforeEach(() => {
  defaultTracker.reset();
  vaults = [];
});

afterEach(async () => {
  // Exorcise every vault that is not already exorcised so the db handles are
  // closed before the test runner tears down the fake-indexeddb context.
  for (const v of vaults) {
    if (v.state !== 'exorcised') {
      await v.exorcise().catch(() => undefined);
    }
  }
  defaultTracker.reset();
  counter = 0;
  vaults = [];
});

// ─── State lifecycle ──────────────────────────────────────────────────────────

describe('unlock', () => {
  it('starts in the empty state', () => {
    const v = freshVault();
    expect(v.state).toBe('empty');
  });

  it('unlocks a new vault and transitions to unlocked', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    expect(v.state).toBe('unlocked');
  });

  it('re-unlocks after lock with the correct passphrase', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    v.lock();
    expect(v.state).toBe('locked');
    await v.unlock(PASS);
    expect(v.state).toBe('unlocked');
  });

  it('wrong passphrase → VaultLockedError and state stays locked', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    v.lock();
    defaultTracker.reset(); // reset refs from first unlock
    await expect(v.unlock('wrong')).rejects.toBeInstanceOf(VaultLockedError);
    expect(v.state).toBe('locked');
  });

  it('wrong passphrase has the exact message "vault locked"', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    v.lock();
    defaultTracker.reset();
    const err = await v.unlock('nope').catch((e: unknown) => e);
    expect((err as Error).message).toBe('vault locked');
  });

  it('near-miss passphrase (case flip) is rejected', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    v.lock();
    defaultTracker.reset();
    await expect(v.unlock(PASS.toUpperCase())).rejects.toBeInstanceOf(VaultLockedError);
  });

  it('failed unlock is non-destructive (R3.4): correct unlock succeeds after failure', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    const id = await v.put({ keep: true });
    v.lock();
    defaultTracker.reset();

    await v.unlock('wrong').catch(() => undefined);
    await v.unlock(PASS);
    expect(await v.get(id)).toEqual({ keep: true, id });
  });

  it('unlock after exorcise throws VaultExorcisedError', async () => {
    const v = freshVault();
    await v.exorcise();
    await expect(v.unlock(PASS)).rejects.toBeInstanceOf(VaultExorcisedError);
  });
});

// ─── Records ─────────────────────────────────────────────────────────────────

describe('put / get / list / delete', () => {
  it('put → get round-trips the record', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    const id = await v.put({ title: 'entry', num: 7 });
    expect(typeof id).toBe('string');
    expect(await v.get(id)).toEqual({ title: 'entry', num: 7, id });
  });

  it('honours a caller-supplied id', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    const id = await v.put({ id: 'custom', v: 1 });
    expect(id).toBe('custom');
    expect(await v.get('custom')).toEqual({ id: 'custom', v: 1 });
  });

  it('get returns undefined for a missing id', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    expect(await v.get('nope')).toBeUndefined();
  });

  it('list returns all records sorted stably by id', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    const ids: string[] = [];
    for (let n = 0; n < 3; n++) {
      ids.push(await v.put({ n }));
    }
    const all = await v.list();
    expect(all.length).toBe(3);
    const sorted = [...ids].sort();
    expect(all.map((r) => (r as { id: string }).id)).toEqual(sorted);
  });

  it('delete removes the record', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    const id = await v.put({ del: true });
    await v.delete(id);
    expect(await v.get(id)).toBeUndefined();
    expect(await v.list()).toHaveLength(0);
  });

  it('put/get/list/delete throw VaultLockedError when not unlocked', async () => {
    const v = freshVault();
    await expect(v.put({})).rejects.toBeInstanceOf(VaultLockedError);
    await expect(v.get('x')).rejects.toBeInstanceOf(VaultLockedError);
    await expect(v.list()).rejects.toBeInstanceOf(VaultLockedError);
    await expect(v.delete('x')).rejects.toBeInstanceOf(VaultLockedError);
  });

  it('all record methods throw VaultExorcisedError after exorcise', async () => {
    const v = freshVault();
    await v.exorcise();
    await expect(v.put({})).rejects.toBeInstanceOf(VaultExorcisedError);
    await expect(v.get('x')).rejects.toBeInstanceOf(VaultExorcisedError);
    await expect(v.list()).rejects.toBeInstanceOf(VaultExorcisedError);
    await expect(v.delete('x')).rejects.toBeInstanceOf(VaultExorcisedError);
  });
});

// ─── lock (QuickExit) ─────────────────────────────────────────────────────────

describe('lock', () => {
  it('lock releases all references and liveCount reaches 0', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    const id = await v.put({ x: 1 });
    await v.get(id);
    await v.list();
    expect(defaultTracker.liveCount()).toBeGreaterThan(0);

    v.lock();

    expect(v.state).toBe('locked');
    expect(defaultTracker.liveCount()).toBe(0);
  });

  it('get after lock throws VaultLockedError', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    const id = await v.put({ s: 1 });
    v.lock();
    await expect(v.get(id)).rejects.toBeInstanceOf(VaultLockedError);
  });

  it('vault is preserved on disk after lock — unlock + get returns record (R6.6)', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    const id = await v.put({ preserve: true });
    v.lock();
    defaultTracker.reset();
    await v.unlock(PASS);
    expect(await v.get(id)).toEqual({ preserve: true, id });
  });

  it('lock is a no-op when already locked and never throws', async () => {
    const v = freshVault();
    expect(() => v.lock()).not.toThrow();
    await v.unlock(PASS);
    v.lock();
    expect(() => v.lock()).not.toThrow();
  });

  it('lock is a no-op after exorcise and never throws', async () => {
    const v = freshVault();
    await v.exorcise();
    expect(() => v.lock()).not.toThrow();
  });
});

// ─── exorcise ────────────────────────────────────────────────────────────────

describe('exorcise', () => {
  it('wipes database, releases references, state becomes exorcised', async () => {
    const v = freshVault();
    const dbName = `vault-unit-${counter}`;
    await v.unlock(PASS);
    const id = await v.put({ s: 'secret' });
    await v.get(id);
    expect(defaultTracker.liveCount()).toBeGreaterThan(0);

    await v.exorcise();

    expect(v.state).toBe('exorcised');
    expect(defaultTracker.liveCount()).toBe(0);

    // If the runtime supports indexedDB.databases(), verify the db is gone.
    const list = (indexedDB as unknown as { databases?: () => Promise<{ name?: string }[]> }).databases;
    if (typeof list === 'function') {
      const names = (await list.call(indexedDB)).map((d: { name?: string }) => d.name ?? '');
      expect(names).not.toContain(dbName);
    }
  });

  it('every method throws VaultExorcisedError after exorcise', async () => {
    const v = freshVault();
    await v.exorcise();
    await expect(v.unlock(PASS)).rejects.toBeInstanceOf(VaultExorcisedError);
    await expect(v.put({})).rejects.toBeInstanceOf(VaultExorcisedError);
    await expect(v.get('x')).rejects.toBeInstanceOf(VaultExorcisedError);
    await expect(v.list()).rejects.toBeInstanceOf(VaultExorcisedError);
    await expect(v.delete('x')).rejects.toBeInstanceOf(VaultExorcisedError);
  });

  it('exorcise is idempotent — second call is a no-op (R4.2)', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    await v.exorcise();
    await expect(v.exorcise()).resolves.toBeUndefined();
    expect(v.state).toBe('exorcised');
  });

  it('exorcise works from the empty state', async () => {
    const v = freshVault();
    await v.exorcise();
    expect(v.state).toBe('exorcised');
  });

  it('exorcise works from the locked state', async () => {
    const v = freshVault();
    await v.unlock(PASS);
    v.lock();
    defaultTracker.reset();
    await v.exorcise();
    expect(v.state).toBe('exorcised');
    expect(defaultTracker.liveCount()).toBe(0);
  });
});

// ─── Persistence across handles ───────────────────────────────────────────────

describe('persistence across handles', () => {
  it('a second openVault handle unlocks the same on-disk vault', async () => {
    // Use a named db so we can open it from two handles. Track both for cleanup.
    const name = `vault-unit-persist-${Date.now()}`;
    const v1 = openVault(name, FAST);
    vaults.push(v1);

    await v1.unlock(PASS);
    const id = await v1.put({ durable: true });
    v1.lock();
    defaultTracker.reset();

    const v2 = openVault(name, FAST);
    vaults.push(v2);

    await v2.unlock(PASS);
    expect(v2.state).toBe('unlocked');
    expect(await v2.get(id)).toEqual({ durable: true, id });
    // exorcise v2; v1 is already locked so afterEach will exorcise it too,
    // but exorcise is idempotent — the db will just be missing, which is a no-op.
    await v2.exorcise();
  });
});
