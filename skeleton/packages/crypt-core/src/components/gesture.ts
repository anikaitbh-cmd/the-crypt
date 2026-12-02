/**
 * Secret gesture configuration and detection hook.
 *
 * The gesture is performed on the decoy container. Detection state lives in
 * refs so it never causes re-renders and is never visible in the DOM.
 *
 * Requirements: 6.2
 */

import { useCallback, useRef } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';

/** `taps` pointer-downs on the decoy within `withinMs` milliseconds. */
export interface TapSequenceGesture {
  type: 'tap-sequence';
  taps: number;
  withinMs: number;
  target?: 'decoy';
}

/** `keys` (KeyboardEvent.key values) pressed in order while focus is in the decoy. */
export interface KeySequenceGesture {
  type: 'key-sequence';
  keys: string[];
}

export type GestureConfig = TapSequenceGesture | KeySequenceGesture;

/** Event handlers to spread on the decoy container element. */
export interface GestureHandlers {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

/**
 * Detect `config` on the element that receives the returned handlers and call
 * `onComplete` once each time the gesture finishes. Does nothing when
 * `enabled` is false.
 */
export function useGesture(
  config: GestureConfig,
  enabled: boolean,
  onComplete: () => void,
): GestureHandlers {
  const tapTimes = useRef<number[]>([]);
  const keyIndex = useRef(0);

  const onPointerDown = useCallback(
    (_event: PointerEvent<HTMLElement>) => {
      if (!enabled || config.type !== 'tap-sequence') return;
      const now = Date.now();
      const recent = tapTimes.current.filter((t) => now - t <= config.withinMs);
      recent.push(now);
      if (recent.length >= config.taps) {
        tapTimes.current = [];
        onComplete();
      } else {
        tapTimes.current = recent;
      }
    },
    [config, enabled, onComplete],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (!enabled || config.type !== 'key-sequence' || config.keys.length === 0) return;
      const expected = config.keys[keyIndex.current];
      if (event.key === expected) {
        keyIndex.current += 1;
      } else {
        keyIndex.current = event.key === config.keys[0] ? 1 : 0;
      }
      if (keyIndex.current >= config.keys.length) {
        keyIndex.current = 0;
        onComplete();
      }
    },
    [config, enabled, onComplete],
  );

  return { onPointerDown, onKeyDown };
}
