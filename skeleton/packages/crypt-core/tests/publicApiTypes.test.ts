/**
 * The public export API must not expose test seams at the type level, and the
 * public wrapper must ignore seam fields passed at runtime.
 */
import { describe, it, expect, expectTypeOf } from 'vitest';
import { exportVault } from '../src/exportImport.js';
import type { ExportOptions } from '../src/exportImport.js';
import { openVault } from '../src/vault.js';

describe('public export API', () => {
  it('ExportOptions has only user-facing keys', () => {
    expectTypeOf<keyof ExportOptions>().toEqualTypeOf<'iterations'>();
  });

  it('rejects seam fields at the type level and ignores them at runtime', async () => {
    const handle = openVault(`types-${crypto.randomUUID()}`, { iterations: 1_000 });
    await handle.unlock('p');
    let seamCalls = 0;
    const seam = (): Promise<never> => {
      seamCalls++;
      return Promise.reject(new Error('seam'));
    };
    const withDerive = await exportVault(handle, 'p', {
      iterations: 1_000,
      // @ts-expect-error deriveKey is an internal seam
      deriveKey: seam,
    });
    const withStage = await exportVault(handle, 'p', {
      iterations: 1_000,
      // @ts-expect-error onStage is an internal seam
      onStage: seam,
    });
    expect(withDerive.length).toBeGreaterThan(0);
    expect(withStage.length).toBeGreaterThan(0);
    expect(seamCalls).toBe(0);
    await handle.exorcise();
  });
});
