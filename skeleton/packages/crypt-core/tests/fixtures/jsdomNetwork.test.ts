import { describe, it, expect } from 'vitest';
import { installNetworkStubs } from './jsdomNetwork';

const g = globalThis as unknown as Record<string, any>;

describe('installNetworkStubs', () => {
  it('makes every network API throw and counts each call by name', () => {
    const stubs = installNetworkStubs();
    try {
      expect(() => g['fetch']('x')).toThrow();
      expect(() => new g['XMLHttpRequest']()).toThrow();
      expect(() => new g['WebSocket']('x')).toThrow();
      expect(() => new g['EventSource']('x')).toThrow();
      expect(() => (navigator as any).sendBeacon('x', 'y')).toThrow();
      expect(stubs.callCount()).toBe(5);
      expect(stubs.calls()).toEqual([
        'fetch',
        'XMLHttpRequest',
        'WebSocket',
        'EventSource',
        'navigator.sendBeacon',
      ]);
      stubs.reset();
      expect(stubs.callCount()).toBe(0);
    } finally {
      stubs.restore();
    }
  });

  it('restore() puts back the original behavior, including absent properties', () => {
    const hadFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
    const hadBeacon = 'sendBeacon' in navigator;
    const beaconBefore = (navigator as any).sendBeacon;
    const stubs = installNetworkStubs();
    stubs.restore();

    expect(Object.getOwnPropertyDescriptor(globalThis, 'fetch')).toEqual(hadFetch);
    expect('sendBeacon' in navigator).toBe(hadBeacon);
    expect((navigator as any).sendBeacon).toBe(beaconBefore);
    expect(stubs.callCount()).toBe(0);
  });
});
