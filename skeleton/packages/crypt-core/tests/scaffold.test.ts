/**
 * Scaffold smoke-test.
 *
 * Confirms that the Vitest + jsdom + fake-indexeddb + WebCrypto environment
 * is wired up correctly. All assertions are trivially true; the value is that
 * the test runner can reach this file, resolve imports, and execute it.
 */

describe('scaffold', () => {
  it('runs in a jsdom environment with window defined', () => {
    expect(typeof window).toBe('object');
  });

  it('provides fake IndexedDB via globalThis.indexedDB', () => {
    expect(typeof indexedDB).toBe('object');
    expect(typeof indexedDB.open).toBe('function');
  });

  it('provides SubtleCrypto via window.crypto.subtle', () => {
    // jsdom 25+ ships a usable SubtleCrypto backed by the OS via node:crypto
    expect(typeof crypto).toBe('object');
    expect(typeof crypto.subtle).toBe('object');
    expect(typeof crypto.subtle.generateKey).toBe('function');
  });

  it('can open and close a fake IndexedDB database', async () => {
    const request = indexedDB.open('smoke-test', 1);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result!);
      request.onerror = () => reject(request.error);
    });
    expect(db.name).toBe('smoke-test');
    db.close();
  });

  it('can run a SubtleCrypto operation end-to-end', async () => {
    const key = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false, // non-extractable, matching the design spec
      ['encrypt', 'decrypt'],
    );
    expect(key.type).toBe('secret');
    expect(key.extractable).toBe(false);
  });
});
