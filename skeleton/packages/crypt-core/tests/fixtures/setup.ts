/**
 * Global Vitest setup: patch globalThis with fake-indexeddb so every test file
 * gets a real-ish IndexedDB without touching the browser or Node native bindings.
 *
 * fake-indexeddb ships its own IDBFactory/IDBDatabase/etc. implementations, all
 * in-memory and synchronously resettable, which is exactly what property tests need.
 */
import 'fake-indexeddb/auto';
