/**
 * Internal export types. Never re-exported from the barrel (`index.ts`).
 */

import type { ExportOptions } from './exportImport.js';

/** Points in `exportVaultInternal` at which a test seam may pause. */
export type ExportStage = 'start' | 'listed' | 'derived' | 'encrypted';

/** Public export options plus test-only seams. */
export interface InternalExportOptions extends ExportOptions {
  /** Awaited at each stage so tests can interleave an exorcise deterministically. */
  onStage?: (stage: ExportStage) => Promise<void>;
  /** Replaces key derivation so a test can hold it pending. Defaults to the real `deriveKey`. */
  deriveKey?: (passphrase: string, salt: Uint8Array, iterations: number) => Promise<CryptoKey>;
}
