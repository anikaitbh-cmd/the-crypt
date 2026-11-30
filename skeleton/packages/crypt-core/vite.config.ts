import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // jsdom gives us window, document, IndexedDB stubs, and WebCrypto
    environment: 'jsdom',

    // Provide fast-check and vitest globals without explicit imports in every file
    globals: true,

    // Run each test file in its own context to prevent cross-test state leakage
    // (critical for IndexedDB tests that use fake-indexeddb per-run)
    isolate: true,

    // Setup file: imports fake-indexeddb and patches globalThis.indexedDB
    setupFiles: ['./tests/fixtures/setup.ts'],

    // Keep test timeouts generous: PBKDF2 at 600k iterations is slow in jsdom
    testTimeout: 30_000,
  },
});
