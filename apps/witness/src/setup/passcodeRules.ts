export type PasscodeIssue = 'too-short' | 'non-digit' | 'mismatch' | null;

export const MIN_PASSCODE_LENGTH = 6;

/** Pure check of a new passcode and its confirmation. */
export function validatePasscode(passcode: string, confirmation: string): PasscodeIssue {
  if (passcode.length < MIN_PASSCODE_LENGTH) return 'too-short';
  if (!/^[0-9]+$/.test(passcode)) return 'non-digit';
  if (passcode !== confirmation) return 'mismatch';
  return null;
}
