import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { canCreateVault, MIN_PASSPHRASE_LENGTH } from '../../src/setup/passphraseRules';

/**
 * Property 14: Passphrase setup succeeds only when length, confirmation, and
 * acknowledgement all hold.
 *
 * **Validates: Requirements 3.3, 3.4, 3.5, 3.7**
 */
describe('Property 14: canCreateVault gate', () => {
  const passphraseArb = fc.string({ maxLength: 20, unit: 'binary' });
  // Confirmation is either equal to the passphrase or an arbitrary string.
  const inputArb = fc
    .record({
      passphrase: passphraseArb,
      other: passphraseArb,
      useSame: fc.boolean(),
      acknowledged: fc.boolean(),
    })
    .map(({ passphrase, other, useSame, acknowledged }) => ({
      passphrase,
      confirmation: useSame ? passphrase : other,
      acknowledged,
    }));

  it('returns true exactly when length >= 8, confirmation matches, and acknowledged', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const expected =
          input.passphrase.length >= MIN_PASSPHRASE_LENGTH &&
          input.confirmation === input.passphrase &&
          input.acknowledged === true;
        expect(canCreateVault(input)).toBe(expected);
      }),
      { numRuns: 500 },
    );
  });

  it('returns true for every valid combination', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 8, maxLength: 40, unit: 'binary' }), (passphrase) => {
        expect(canCreateVault({ passphrase, confirmation: passphrase, acknowledged: true })).toBe(true);
      }),
    );
  });

  it('returns false when any one condition is violated', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 8, maxLength: 40, unit: 'binary' }),
        // maxLength counts code points; filter on UTF-16 length, which the gate uses.
        fc.string({ maxLength: 7, unit: 'binary' }).filter((s) => s.length < MIN_PASSPHRASE_LENGTH),
        (passphrase, short) => {
          expect(canCreateVault({ passphrase, confirmation: passphrase, acknowledged: false })).toBe(false);
          expect(canCreateVault({ passphrase, confirmation: passphrase + 'x', acknowledged: true })).toBe(false);
          expect(canCreateVault({ passphrase: short, confirmation: short, acknowledged: true })).toBe(false);
        },
      ),
    );
  });

  it('boundary: 7 characters fails, 8 characters passes', () => {
    expect(canCreateVault({ passphrase: 'abcdefg', confirmation: 'abcdefg', acknowledged: true })).toBe(false);
    expect(canCreateVault({ passphrase: 'abcdefgh', confirmation: 'abcdefgh', acknowledged: true })).toBe(true);
  });
});
