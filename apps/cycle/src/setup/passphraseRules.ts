export const MIN_PASSPHRASE_LENGTH = 8;

export interface VaultSetupInput {
  passphrase: string;
  confirmation: string;
  acknowledged: boolean;
}

/** Pure gate: true only when length, confirmation match, and acknowledgement all hold. */
export function canCreateVault(input: VaultSetupInput): boolean {
  return (
    input.passphrase.length >= MIN_PASSPHRASE_LENGTH &&
    input.confirmation === input.passphrase &&
    input.acknowledged
  );
}
