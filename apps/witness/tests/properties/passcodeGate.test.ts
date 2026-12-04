import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { classifyEqualsPress } from '../../src/calculator/PasscodeGate';

const digitString = (minLength: number, maxLength = 30) =>
  fc.array(fc.constantFrom(...'0123456789'), { minLength, maxLength }).map((a) => a.join(''));

// Calculator-style characters that are not digits.
const nonDigitChar = fc.constantFrom('+', '-', '×', '÷', '*', '/', '.', '%', ' ', 'a', '٣', '-');

// A digit string with exactly one non-digit character inserted somewhere.
const withNonDigit = fc
  .tuple(digitString(0), nonDigitChar, digitString(0))
  .map(([a, bad, b]) => a + bad + b);

describe('classifyEqualsPress', () => {
  // Feature: witness-app, Property 2: Calculator equals-press classification
  // **Validates: Requirements 3.3, 3.6, 3.10**
  it('attemptUnlock with the buffer for digits-only buffers of length >= 6', () => {
    fc.assert(
      fc.property(digitString(6), (buffer) => {
        expect(classifyEqualsPress(buffer)).toEqual({ kind: 'attemptUnlock', passcode: buffer });
      }),
      { numRuns: 100 },
    );
  });

  // Feature: witness-app, Property 2: Calculator equals-press classification
  // **Validates: Requirements 3.3, 3.6, 3.10**
  it('evaluate for digits-only buffers shorter than 6 (including empty)', () => {
    fc.assert(
      fc.property(digitString(0, 5), (buffer) => {
        expect(classifyEqualsPress(buffer)).toEqual({ kind: 'evaluate' });
      }),
      { numRuns: 100 },
    );
  });

  // Feature: witness-app, Property 2: Calculator equals-press classification
  // **Validates: Requirements 3.3, 3.6, 3.10**
  it('evaluate for buffers containing an operator, decimal point, or other non-digit', () => {
    fc.assert(
      fc.property(withNonDigit, (buffer) => {
        expect(classifyEqualsPress(buffer)).toEqual({ kind: 'evaluate' });
      }),
      { numRuns: 100 },
    );
  });

  // Feature: witness-app, Property 2: Calculator equals-press classification
  // **Validates: Requirements 3.3, 3.6, 3.10**
  it('matches the iff definition for arbitrary strings', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), digitString(0), withNonDigit), (buffer) => {
        const shouldUnlock = buffer.length >= 6 && /^[0-9]+$/.test(buffer);
        expect(classifyEqualsPress(buffer)).toEqual(
          shouldUnlock ? { kind: 'attemptUnlock', passcode: buffer } : { kind: 'evaluate' },
        );
      }),
      { numRuns: 100 },
    );
  });
});
