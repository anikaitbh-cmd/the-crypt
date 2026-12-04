export type CalculatorIntent =
  | { kind: 'evaluate' }
  | { kind: 'attemptUnlock'; passcode: string };

const MIN_PASSCODE_LENGTH = 6;
const DIGITS_ONLY = /^[0-9]+$/;

/** Decide, on an equals press, whether to attempt an unlock (digits-only,
 *  length >= 6) or just evaluate (Requirements 3.3, 3.6, 3.10). */
export function classifyEqualsPress(buffer: string): CalculatorIntent {
  if (buffer.length >= MIN_PASSCODE_LENGTH && DIGITS_ONLY.test(buffer)) {
    return { kind: 'attemptUnlock', passcode: buffer };
  }
  return { kind: 'evaluate' };
}
