/**
 * verifyPassphrase error paths and an unlocked-vault regression.
 * PBKDF2 stays at 1,000 iterations.
 *
 * **Validates: Requirements 14.5, 14.9**
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { openVault } from '../src/vault.js';
import type { VaultHandle } from '../src/vault.js';
import { VaultExorcisedError } from '../src/errors.js';
import { deferred } from './fixtures/deferred.js';

const FAST = { iterations: 1_000 };
const PASS = 'verify passphrase';

function freshName(): string {
  return `verify-${crypto.randomUUID()}`;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('verifyPassphrase error paths', () => {
  it('throws VaultExorcisedError on an already-exorcised handle', async () => {
    const vault = openVault(freshName(), FAST);
    await vault.unlock(PASS);
    await vault.exorcise();
    await expect(vault.verifyPassphrase(PASS)).rejects.toBeInstanceOf(VaultExorcisedError);
  });

  it('throws VaultExorcisedError when exorcise completes mid-call', async () => {
    const name = freshName();
    const vault: VaultHandle = openVault(name, FAST);
    await vault.unlock(PASS);

    // Pause verifyPassphrase inside key derivation, after it has read the
    // salt and verifier, so exorcise lands in the middle of the call.
    const reached = deferred();
    const gate = deferred();
    const realImportKey = crypto.subtle.importKey.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, 'importKey').mockImplementationOnce(async (...args) => {
      reached.resolve();
      await gate.promise;
      return (realImportKey as (...a: unknown[]) => Promise<CryptoKey>)(...args);
    });

    const outcome = vault.verifyPassphrase(PASS).then(
      (value) => value,
      (error: unknown) => error,
    );
    await reached.promise;
    await vault.exorcise();
    gate.resolve();

    expect(await outcome).toBeInstanceOf(VaultExorcisedError);
    expect(vault.state).toBe('exorcised');
  });

  it('resolves true for the correct passphrase on an unlocked vault', async () => {
    const vault = openVault(freshName(), FAST);
    await vault.unlock(PASS);
    expect(vault.state).toBe('unlocked');
    await expect(vault.verifyPassphrase(PASS)).resolves.toBe(true);
    expect(vault.state).toBe('unlocked');
    await vault.exorcise();
  });
});
