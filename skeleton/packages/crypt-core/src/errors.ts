/**
 * crypt-core error taxonomy.
 *
 * Security rule: every decryption-path failure (wrong passphrase, corrupted
 * ciphertext, malformed export header, truncated container) surfaces as the
 * identical `VaultLockedError` with the identical message. No error type,
 * message, or structure distinguishes which step failed. (Requirements 3.1, 3.3, 5.4)
 */

/** The single generic failure. Same message for every cause. */
export class VaultLockedError extends Error {
  override readonly name = 'VaultLockedError' as const;

  constructor() {
    super('vault locked');
  }
}

/** Any operation attempted after exorcise. (Requirement 4.3) */
export class VaultExorcisedError extends Error {
  override readonly name = 'VaultExorcisedError' as const;

  constructor() {
    super('vault exorcised');
  }
}

/**
 * Import over an existing vault with a different salt without confirmation
 * (`confirmOverwrite: true`). Reveals conflict existence only — never vault
 * contents.
 */
export class ImportConflictError extends Error {
  override readonly name = 'ImportConflictError' as const;

  constructor() {
    super('import conflict');
  }
}
