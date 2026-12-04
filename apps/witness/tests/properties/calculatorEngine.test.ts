import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  ERROR_TEXT,
  INITIAL_STATE,
  calculate,
  evaluate,
  pressKey,
  type CalculatorKey,
  type CalculatorState,
  type Operator,
} from '../../src/calculator/calculatorEngine';

const RUNS = { numRuns: 100 };

interface Operand {
  text: string;
  value: number;
}

// Non-negative integers and one-decimal numbers, written as the user would type them.
const operand: fc.Arbitrary<Operand> = fc.oneof(
  fc.integer({ min: 0, max: 999 }).map((n) => ({ text: String(n), value: n })),
  fc
    .tuple(fc.integer({ min: 0, max: 99 }), fc.integer({ min: 0, max: 9 }))
    .map(([whole, tenth]) => ({ text: `${whole}.${tenth}`, value: Number(`${whole}.${tenth}`) })),
);

const operator: fc.Arbitrary<Operator> = fc.constantFrom<Operator>('+', '-', '×', '÷');

const expressionParts = fc
  .tuple(operand, fc.array(fc.tuple(operator, operand), { maxLength: 6 }))
  .map(([first, rest]) => ({ first, rest }));

const render = (parts: { first: Operand; rest: [Operator, Operand][] }): string =>
  parts.first.text + parts.rest.map(([op, o]) => op + o.text).join('');

/**
 * Independent reference: sum of terms, where each term is a left-to-right chain of × and ÷.
 * Returns null when any divisor is zero.
 */
function reference(parts: { first: Operand; rest: [Operator, Operand][] }): number | null {
  const terms: number[] = [];
  const signs: number[] = [1];
  let term = parts.first.value;
  for (const [op, o] of parts.rest) {
    if (op === '×') {
      term *= o.value;
    } else if (op === '÷') {
      if (o.value === 0) return null;
      term /= o.value;
    } else {
      terms.push(term);
      signs.push(op === '+' ? 1 : -1);
      term = o.value;
    }
  }
  terms.push(term);
  return terms.reduce((sum, t, i) => sum + signs[i]! * t, 0);
}

const closeTo = (actual: number, expected: number): boolean =>
  Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected));

describe('calculator engine properties', () => {
  // Feature: witness-app, Property 3: Arithmetic evaluation is correct for valid expressions
  // **Validates: Requirements 1.3, 1.4**
  it('Property 3: evaluate matches a reference, and undefined results give "Error"', () => {
    fc.assert(
      fc.property(expressionParts, (parts) => {
        const text = render(parts);
        const expected = reference(parts);
        const actual = evaluate(text);
        if (expected === null) {
          expect(actual).toBeNull();
          expect(calculate(text)).toBe(ERROR_TEXT);
        } else {
          expect(actual).not.toBeNull();
          expect(closeTo(actual as number, expected)).toBe(true);
          expect(calculate(text)).not.toBe(ERROR_TEXT);
        }
      }),
      RUNS,
    );
  });

  it('division by a zero literal is an Error', () => {
    expect(calculate('5÷0')).toBe(ERROR_TEXT);
    expect(calculate('0÷0')).toBe(ERROR_TEXT);
    expect(calculate('1+2÷0.0')).toBe(ERROR_TEXT);
  });

  const anyKey: fc.Arbitrary<CalculatorKey> = fc.constantFrom<CalculatorKey>(
    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '+', '-', '×', '÷', '=', 'C',
  );

  const anyState: fc.Arbitrary<CalculatorState> = fc.oneof(
    fc.record({ expression: fc.string(), result: fc.string(), fresh: fc.boolean() }),
    fc.record({ expression: fc.string(), result: fc.constant(ERROR_TEXT), fresh: fc.boolean() }),
    fc.array(anyKey, { maxLength: 30 }).map((keys) => keys.reduce(pressKey, INITIAL_STATE)),
  );

  // Feature: witness-app, Property 4: Clear always returns to the same reset state
  // **Validates: Requirements 1.5**
  it('Property 4: the clear key always returns to the "0"/"0" reset state', () => {
    fc.assert(
      fc.property(anyState, (state) => {
        const next = pressKey(state, 'C');
        expect(next.expression).toBe('0');
        expect(next.result).toBe('0');
        expect(next).toEqual(INITIAL_STATE);
      }),
      RUNS,
    );
  });
});
