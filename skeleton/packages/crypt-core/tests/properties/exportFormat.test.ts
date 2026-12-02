/**
 * Property-based tests for the export/import container.
 *
 * **Feature: crypt-core, Property 11: Export/import round-trip returns identical records**
 * **Feature: crypt-core, Property 12: Export contains no plaintext**
 * **Feature: crypt-core, Property 13: Corrupted export fails closed**
 * **Feature: crypt-core, Property 14: Container header round-trip**
 *
 * PBKDF2 runs at a low iteration count so 100 runs stay fast. Vaults are
 * capped at 8 records per run (instead of arbVault's 50) because each record
 * can carry a payload of up to 64 KB, and 50 of those per run would make 100
 * runs too slow.
 */

import * as fc from 'fast-check';
import { openVault } from '../../src/vault.js';
import type { VaultHandle } from '../../src/vault.js';
import { exportVault, importVault } from '../../src/exportImport.js';
import {
  writeHeader,
  parseHeader,
  headerByteLength,
} from '../../src/exportFormat.js';
import type { ExportHeader } from '../../src/exportFormat.js';
import { VaultLockedError } from '../../src/errors.js';
import { arbRecord, arbPassphrase } from '../generators.js';
import { dumpRaw } from '../fixtures/fakeIdb.js';

const FAST = { iterations: 1_000 };
const NUM_RUNS = 100;
const TEST_TIMEOUT_MS = 120_000;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;

/** Vaults of 0–8 records; see file header for why not arbVault. */
const arbSmallVault = fc.array(arbRecord, { minLength: 0, maxLength: 8 });

function freshDbName(): string {
  return `export-format-test-${crypto.randomUUID()}`;
}

/** Create, unlock, and fill a source vault. Caller must lock/exorcise it. */
async function buildSourceVault(
  passphrase: string,
  records: Record<string, unknown>[],
): Promise<VaultHandle> {
  const vault = openVault(freshDbName(), FAST);
  await vault.unlock(passphrase);
  for (const record of records) {
    await vault.put(record);
  }
  return vault;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function sortById(records: Record<string, unknown>[]): Record<string, unknown>[] {
  return [...records].sort((a, b) => {
    const aId = String(a['id']);
    const bId = String(b['id']);
    return aId < bId ? -1 : aId > bId ? 1 : 0;
  });
}

// **Feature: crypt-core, Property 11: Export/import round-trip returns identical records**
describe('Property 11 — Export/import round-trip returns identical records', () => {
  it(
    'importing an export into a fresh db yields deep-equal records',
    async () => {
      await fc.assert(
        fc.asyncProperty(arbPassphrase, arbSmallVault, async (passphrase, records) => {
          const source = await buildSourceVault(passphrase, records);
          const expected = sortById(await source.list());
          const file = await exportVault(source, passphrase, FAST);
          source.lock();

          const imported = await importVault(freshDbName(), file, passphrase, {
            confirmOverwrite: false,
            iterations: FAST.iterations,
          });
          try {
            await imported.unlock(passphrase);
            const actual = sortById(await imported.list());
            expect(actual).toEqual(expected);
            expect(actual).toHaveLength(records.length);
          } finally {
            await imported.exorcise();
            await source.exorcise();
          }
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TEST_TIMEOUT_MS,
  );
});

// **Feature: crypt-core, Property 12: Export contains no plaintext**
describe('Property 12 — Export contains no plaintext', () => {
  it(
    'no record marker appears in the export bytes (latin1, UTF-8, or base64 view)',
    async () => {
      await fc.assert(
        fc.asyncProperty(arbPassphrase, arbSmallVault, async (passphrase, records) => {
          const source = await buildSourceVault(passphrase, records);
          try {
            const file = await exportVault(source, passphrase, FAST);
            const latin1 = new TextDecoder('latin1').decode(file);
            const utf8 = new TextDecoder('utf-8').decode(file);
            const base64 = bytesToBase64(file);
            for (const record of records) {
              const marker = record['__marker__'] as string;
              expect(marker).toHaveLength(24);
              expect(latin1.includes(marker)).toBe(false);
              expect(utf8.includes(marker)).toBe(false);
              expect(base64.includes(marker)).toBe(false);
            }
          } finally {
            await source.exorcise();
          }
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TEST_TIMEOUT_MS,
  );
});

// **Feature: crypt-core, Property 13: Corrupted export fails closed**
describe('Property 13 — Corrupted export fails closed', () => {
  it(
    'a single bit flip in the ciphertext rejects with VaultLockedError and leaves the destination unchanged',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          arbPassphrase,
          arbSmallVault,
          fc.nat(),
          fc.integer({ min: 0, max: 7 }),
          fc.boolean(),
          async (passphrase, records, indexSeed, bit, destinationHasVault) => {
            const source = await buildSourceVault(passphrase, records);
            const file = await exportVault(source, passphrase, FAST);
            source.lock();

            // Ciphertext region: after header, salt and IV. Always >= 16 bytes (GCM tag).
            const ciphertextStart = headerByteLength(file) + SALT_LENGTH + IV_LENGTH;
            const index = ciphertextStart + (indexSeed % (file.length - ciphertextStart));
            const corrupted = file.slice();
            corrupted[index] = corrupted[index]! ^ (1 << bit);

            // Destination: either brand new, or an existing vault with other data.
            const destName = freshDbName();
            let dest: VaultHandle | undefined;
            if (destinationHasVault) {
              dest = openVault(destName, FAST);
              await dest.unlock('destination passphrase');
              await dest.put({ id: 'keep', value: 1 });
              dest.lock();
            }
            const before = await dumpRaw(destName);

            let thrown: unknown;
            try {
              await importVault(destName, corrupted, passphrase, {
                confirmOverwrite: true,
                iterations: FAST.iterations,
              });
            } catch (err) {
              thrown = err;
            }

            try {
              expect(thrown).toBeInstanceOf(VaultLockedError);
              expect((thrown as Error).message).toBe('vault locked');

              const after = await dumpRaw(destName);
              expect(Array.from(after)).toEqual(Array.from(before));
              if (!destinationHasVault) {
                // Fresh destination: no salt, verifier, or records were written.
                const dump = JSON.parse(new TextDecoder().decode(after)) as Record<
                  string,
                  unknown
                >;
                const text = JSON.stringify(dump);
                expect(text).not.toContain('"salt"');
                expect(text).not.toContain('"verifier"');
              }
            } finally {
              if (dest !== undefined) await dest.exorcise();
              await source.exorcise();
            }
          },
        ),
        { numRuns: NUM_RUNS },
      );
    },
    TEST_TIMEOUT_MS,
  );
});

// **Feature: crypt-core, Property 14: Container header round-trip**
describe('Property 14 — Container header round-trip', () => {
  const arbHeader: fc.Arbitrary<ExportHeader> = fc.record({
    version: fc.constant<1>(1),
    kdf: fc.constant<'PBKDF2-SHA256'>('PBKDF2-SHA256'),
    iterations: fc.integer({ min: 1, max: 10_000_000 }),
    cipher: fc.constant<'AES-GCM-256'>('AES-GCM-256'),
    app: fc.fullUnicodeString({ minLength: 0, maxLength: 64 }),
    recordCount: fc.nat({ max: 1_000_000 }),
    createdAt: fc
      .date({ min: new Date('1970-01-01T00:00:00Z'), max: new Date('2999-12-31T23:59:59Z') })
      .filter((d) => !Number.isNaN(d.getTime()))
      .map((d) => d.toISOString()),
  });

  /** Assert `fn` throws exactly VaultLockedError('vault locked'). */
  function expectGenericError(fn: () => unknown): void {
    let thrown: unknown;
    try {
      fn();
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(VaultLockedError);
    expect((thrown as Error).message).toBe('vault locked');
    expect((thrown as Error).name).toBe('VaultLockedError');
  }

  it(
    'parseHeader(writeHeader(x)) deep-equals x',
    () => {
      fc.assert(
        fc.property(arbHeader, (header) => {
          expect(parseHeader(writeHeader(header))).toEqual(header);
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'random byte strings throw the generic error',
    () => {
      fc.assert(
        fc.property(fc.uint8Array({ minLength: 0, maxLength: 256 }), (bytes) => {
          expectGenericError(() => parseHeader(bytes));
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'truncated valid headers throw the generic error',
    () => {
      fc.assert(
        fc.property(arbHeader, fc.nat(), (header, cut) => {
          const bytes = writeHeader(header);
          const truncated = bytes.slice(0, cut % bytes.length); // strictly shorter
          expectGenericError(() => parseHeader(truncated));
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'headers with wrong magic throw the generic error',
    () => {
      fc.assert(
        fc.property(
          arbHeader,
          fc.integer({ min: 0, max: 3 }),
          fc.integer({ min: 1, max: 255 }),
          (header, position, delta) => {
            const bytes = writeHeader(header);
            bytes[position] = (bytes[position]! + delta) & 0xff; // always changes the byte
            expectGenericError(() => parseHeader(bytes));
          },
        ),
        { numRuns: NUM_RUNS },
      );
    },
    TEST_TIMEOUT_MS,
  );
});
