import { describe, it } from 'vitest';
import fc from 'fast-check';
import { isDescriptionValid, isTimestampValid } from '../../src/log/entryValidation';

const whitespaceChar = fc.constantFrom(' ', '\t', '\n', '\r', '\u00a0', '\u2003', '\u3000');
const whitespaceOnly = fc.array(whitespaceChar).map((chars) => chars.join(''));
const visibleChar = fc
  .string({ minLength: 1, maxLength: 1 })
  .filter((c) => c.trim().length > 0);

describe('entry form validation properties', () => {
  // Feature: witness-app, Property 6: Whitespace-only descriptions are rejected
  // **Validates: Requirements 4.4**
  it('rejects whitespace-only descriptions, including the empty string', () => {
    fc.assert(fc.property(whitespaceOnly, (s) => !isDescriptionValid(s)), { numRuns: 100 });
  });

  // **Validates: Requirements 4.4**
  it('accepts any description containing a non-whitespace character', () => {
    fc.assert(
      fc.property(whitespaceOnly, visibleChar, whitespaceOnly, (before, c, after) =>
        isDescriptionValid(before + c + after),
      ),
      { numRuns: 100 },
    );
  });

  // Feature: witness-app, Property 7: Invalid timestamps are rejected
  // **Validates: Requirements 4.5**
  it('rejects strings that do not parse as a date', () => {
    fc.assert(
      fc.property(
        fc.string().filter((s) => Number.isNaN(Date.parse(s))),
        (s) => !isTimestampValid(s),
      ),
      { numRuns: 100 },
    );
  });

  // **Validates: Requirements 4.5**
  it('accepts valid datetime-local strings', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date('1971-01-01T00:00:00Z'), max: new Date('2099-12-31T00:00:00Z'), noInvalidDate: true }),
        (date) => isTimestampValid(date.toISOString().slice(0, 16)),
      ),
      { numRuns: 100 },
    );
  });
});
