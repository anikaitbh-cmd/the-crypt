/**
 * Test fixture: replaces every browser network API with a stub that counts the
 * call, records only the API name (never arguments, which could hold data), and
 * throws. Property 16 asserts the count stays at 0.
 */

export interface NetworkStubs {
  callCount(): number;
  calls(): string[];
  restore(): void;
  reset(): void;
}

interface Target {
  owner: object;
  name: string;
  label: string;
}

export function installNetworkStubs(): NetworkStubs {
  let recorded: string[] = [];

  const targets: Target[] = [
    { owner: globalThis, name: 'fetch', label: 'fetch' },
    { owner: globalThis, name: 'XMLHttpRequest', label: 'XMLHttpRequest' },
    { owner: globalThis, name: 'WebSocket', label: 'WebSocket' },
    { owner: globalThis, name: 'EventSource', label: 'EventSource' },
    { owner: navigator, name: 'sendBeacon', label: 'navigator.sendBeacon' },
  ];

  // Own descriptor, or undefined when the property was absent or inherited.
  const originals = targets.map((t) => Object.getOwnPropertyDescriptor(t.owner, t.name));

  for (const t of targets) {
    const stub = function networkStub(): never {
      recorded.push(t.label);
      throw new Error(`Network access is forbidden (${t.label})`);
    };
    Object.defineProperty(t.owner, t.name, {
      value: stub,
      configurable: true,
      writable: true,
      enumerable: true,
    });
  }

  let restored = false;

  return {
    callCount: () => recorded.length,
    calls: () => [...recorded],
    reset: () => {
      recorded = [];
    },
    restore: () => {
      if (restored) return;
      restored = true;
      targets.forEach((t, i) => {
        const original = originals[i];
        if (original) {
          Object.defineProperty(t.owner, t.name, original);
        } else {
          // Was absent or inherited from a prototype: remove our own stub.
          delete (t.owner as Record<string, unknown>)[t.name];
        }
      });
    },
  };
}
