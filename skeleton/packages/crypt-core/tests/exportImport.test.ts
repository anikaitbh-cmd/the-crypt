/**
 * Unit tests for exportVault / importVault (src/exportImport.ts).
 * Low PBKDF2 iterations keep the suite fast.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { openVault } from '../src/vault.js';
import type { VaultHandle } from '../src/vault.js';
import { exportVault, importVault } from '../src/exportImport.js';
import { VaultLockedError, ImportConflictError } from '../src/errors.js';

const FAST = { iterations: 1_000 };
const PASS = 'export passphrase';
let counter = 0;
let handles: VaultHandle[] = [];

function freshName(): string {
  counter += 1;
  return `export-unit-${counter}`;
}

async function unlockedVault(name: string, pass = PASS): Promise<VaultHandle> {
  const v = openVault(name, FAST);
  handles.push(v);
  await v.unlock(pass);
  return v;
}

afterEach(async () => {
  for (const h of handles) await h.exorcise();
  handles = [];
});

describe('exportVault / importVault', () => {
  it('round-trips an empty vault', async () => {
    const src = await unlockedVault(freshName());
    const file = await exportVault(src, PASS, FAST);
    const imported = await importVault(freshName(), file, PASS, { confirmOverwrite: false });
    handles.push(imported);
    await imported.unlock(PASS);
    expect(await imported.list()).toEqual([]);
  });

  it('round-trips records', async () => {
    const src = await unlockedVault(freshName());
    await src.put({ id: 'a', text: 'héllo' });
    await src.put({ id: 'b', n: 2 });
    const file = await exportVault(src, PASS, FAST);
    const imported = await importVault(freshName(), file, PASS, { confirmOverwrite: false });
    handles.push(imported);
    await imported.unlock(PASS);
    expect(await imported.list()).toEqual(await src.list());
  });

  it('fails closed on wrong passphrase and leaves the destination unchanged', async () => {
    const src = await unlockedVault(freshName());
    await src.put({ id: 'a', v: 1 });
    const file = await exportVault(src, PASS, FAST);

    const destName = freshName();
    const dest = await unlockedVault(destName, 'dest pass');
    await dest.put({ id: 'keep', v: 9 });
    dest.lock();

    await expect(
      importVault(destName, file, 'wrong', { confirmOverwrite: true }),
    ).rejects.toBeInstanceOf(VaultLockedError);

    await dest.unlock('dest pass');
    expect(await dest.list()).toEqual([{ id: 'keep', v: 9 }]);
  });

  it('fails closed on a tampered header', async () => {
    const src = await unlockedVault(freshName());
    const file = await exportVault(src, PASS, FAST);
    file[file.length - 1] = file[file.length - 1]! ^ 1;
    await expect(
      importVault(freshName(), file, PASS, { confirmOverwrite: false }),
    ).rejects.toBeInstanceOf(VaultLockedError);
  });

  it('requires confirmOverwrite when the destination has a different salt', async () => {
    const src = await unlockedVault(freshName());
    await src.put({ id: 'new', v: 1 });
    const file = await exportVault(src, PASS, FAST);

    const destName = freshName();
    const dest = await unlockedVault(destName, 'dest pass');
    await dest.put({ id: 'old', v: 0 });
    dest.lock();

    await expect(
      importVault(destName, file, PASS, { confirmOverwrite: false }),
    ).rejects.toBeInstanceOf(ImportConflictError);

    // Destination still has the old vault.
    await dest.unlock('dest pass');
    expect(await dest.list()).toEqual([{ id: 'old', v: 0 }]);
    dest.lock();

    const replaced = await importVault(destName, file, PASS, { confirmOverwrite: true });
    handles.push(replaced);
    await replaced.unlock(PASS);
    expect(await replaced.list()).toEqual([{ id: 'new', v: 1 }]);
    // Two handles share this database; close this one's connection so
    // exorcise cleanup of the other is not blocked.
    replaced.lock();
  });
});
