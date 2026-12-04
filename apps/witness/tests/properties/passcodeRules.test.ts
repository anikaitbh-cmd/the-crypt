import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { validatePasscode } from '../../src/setup/passcodeRules';

const digits = (min: number) =>
  fc.array(fc.constantFrom(...'0123456789'), { minLength: min, maxLength: 30 }).map((a) => a.join(''));

describe('validatePasscode', () => {
  // **Validates: Requirements 2.3, 2.4, 2.5**
  it('too-short for fewer than 6 characters', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 5 }), fc.string(), (p, c) => {
        expect(validatePasscode(p, c)).toBe('too-short');
      }),
    );
  });

  it('non-digit for 6+ chars containing a non-digit', () => {
    fc.assert(
      fc.property(digits(5), fc.constantFrom('a', ' ', '-', '٣', '.'), digits(0), (a, bad, b) => {
        expect(validatePasscode(a + bad + b, a + bad + b)).toBe('non-digit');
      }),
    );
  });

  it('mismatch for valid passcode differing from confirmation', () => {
    fc.assert(
      fc.property(digits(6), fc.string(), (p, c) => {
        fc.pre(p !== c);
        expect(validatePasscode(p, c)).toBe('mismatch');
      }),
    );
  });

  it('null for valid passcode of any length >= 6 equal to confirmation', () => {
    fc.assert(
      fc.property(digits(6), (p) => {
        expect(validatePasscode(p, p)).toBeNull();
      }),
    );
  });
});
