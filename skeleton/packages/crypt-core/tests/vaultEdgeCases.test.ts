/**
 * Edge-case example tests: empty-string and nested-empty records, and their
 * survival through export/import. (Empty-vault export and the import
 * confirmation gate are covered in exportImport.test.ts.)
 * Requirements: 5.4, 2.3
 */
import { describe, it, expect, afterEach } from 'vitest';
import { openVault } from '../src/vault.js';
import type { VaultHandle } from '../src/vault.js';
import { exportVault, importVault } from '../src/exportImport.js';

const FAST = { iterations: 1_000 };
const PASS = 'edge passphrase';
let counter = 0;
let handles: VaultHandle[] = [];

function freshName(): string {
  counter += 1;
  return `edge-${counter}-${Math.random().toString(36).slice(2)}`;
}

afterEach(async () => {
  for (const h of handles) await h.exorcise();
  handles = [];
});

const emptyish = {
  id: 'empty',
  s: '',
  nested: { a: '', b: {}, c: [], d: [{}, [], ''] },
  list: [],
  obj: {},
  zero: 0,
  no: false,
  nothing: null,
};

describe('records with empty values', () => {
  it('round-trips through put/get', async () => {
    const v = openVault(freshName(), FAST);
    handles.push(v);
    await v.unlock(PASS);
    await v.put(emptyish);
    expect(await v.get('empty')).toEqual(emptyish);
  });

  it('round-trips through export/import', async () => {
    const src = openVault(freshName(), FAST);
    handles.push(src);
    await src.unlock(PASS);
    await src.put(emptyish);
    const file = await exportVault(src, PASS, FAST);

    const dest = await importVault(freshName(), file, PASS, { confirmOverwrite: false });
    handles.push(dest);
    await dest.unlock(PASS);
    expect(await dest.list()).toEqual([emptyish]);
  });
});
