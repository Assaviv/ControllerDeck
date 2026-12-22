import { useRef, type PointerEvent } from 'react';

/**
 * Long-press on the element's own background, not on a button or a tile inside it (tiles that
 * aren't buttons, like sliders and the trackpad, carry `data-tile`). Moving more than `slop` px
 * or lifting the finger cancels it, so scrolls and taps are unaffected.
 */
export function useLongPress(onLongPress: () => void, ms = 600, slop = 10) {
  const timer = useRef<number | null>(null);
  const start = useRef({ x: 0, y: 0 });

  const cancel = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  return {
    onPointerDown(e: PointerEvent) {
      if ((e.target as Element).closest('button, a, input, [data-tile], [role="dialog"]')) return;
      start.current = { x: e.clientX, y: e.clientY };
      cancel();
      timer.current = window.setTimeout(() => {
        timer.current = null;
        onLongPress();
      }, ms);
    },
    onPointerMove(e: PointerEvent) {
      if (Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > slop) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
  };
}
