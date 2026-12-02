/**
 * Export container format (v1): pure byte-level header functions.
 *
 * Layout: magic "CRYP" (4) | version u16 BE (2) | header length u32 BE (4) |
 * header JSON, UTF-8 (N) | ...salt, IV, ciphertext follow in a full container.
 *
 * Every parse failure throws the generic VaultLockedError. (Requirement 5.5)
 */

import { VaultLockedError } from './errors.js';

export interface ExportHeader {
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-GCM-256';
  app: string;
  recordCount: number;
  createdAt: string;
}

/** Bytes before the header JSON: magic (4) + version (2) + header length (4). */
export const HEADER_PREFIX_LENGTH = 10;

const MAGIC = [0x43, 0x52, 0x59, 0x50]; // "CRYP"
const CONTAINER_VERSION = 1;

export function writeHeader(header: ExportHeader): Uint8Array {
  const json = new TextEncoder().encode(
    JSON.stringify({
      version: header.version,
      kdf: header.kdf,
      iterations: header.iterations,
      cipher: header.cipher,
      app: header.app,
      recordCount: header.recordCount,
      createdAt: header.createdAt,
    }),
  );
  const out = new Uint8Array(HEADER_PREFIX_LENGTH + json.length);
  out.set(MAGIC, 0);
  const view = new DataView(out.buffer);
  view.setUint16(4, CONTAINER_VERSION, false);
  view.setUint32(6, json.length, false);
  out.set(json, HEADER_PREFIX_LENGTH);
  return out;
}

/** Total bytes of magic + version + length + header JSON. Throws on malformed input. */
export function headerByteLength(bytes: Uint8Array): number {
  if (bytes.length < HEADER_PREFIX_LENGTH) throw new VaultLockedError();
  for (let i = 0; i < MAGIC.length; i++) {
    if (bytes[i] !== MAGIC[i]) throw new VaultLockedError();
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(4, false) !== CONTAINER_VERSION) throw new VaultLockedError();
  const total = HEADER_PREFIX_LENGTH + view.getUint32(6, false);
  if (total > bytes.length) throw new VaultLockedError();
  return total;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function toHeader(value: unknown): ExportHeader {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new VaultLockedError();
  }
  const v = value as Record<string, unknown>;
  if (
    v.version !== 1 ||
    v.kdf !== 'PBKDF2-SHA256' ||
    v.cipher !== 'AES-GCM-256' ||
    !isNonNegativeInteger(v.iterations) ||
    v.iterations < 1 ||
    typeof v.app !== 'string' ||
    !isNonNegativeInteger(v.recordCount) ||
    typeof v.createdAt !== 'string'
  ) {
    throw new VaultLockedError();
  }
  return {
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: v.iterations,
    cipher: 'AES-GCM-256',
    app: v.app,
    recordCount: v.recordCount,
    createdAt: v.createdAt,
  };
}

export function parseHeader(bytes: Uint8Array): ExportHeader {
  try {
    const end = headerByteLength(bytes);
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes.subarray(HEADER_PREFIX_LENGTH, end),
    );
    return toHeader(JSON.parse(text));
  } catch {
    throw new VaultLockedError();
  }
}
