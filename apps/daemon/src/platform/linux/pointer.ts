import type { Runner } from '../../exec.js';
import type { Pointer } from '../platform.js';
import { buttonEvents, moveEvents, wheelEvents } from './events.js';
import type { InputSink } from './ydotoold.js';
import { runYdotool } from './ydotool.js';

/** `ydotool mousemove --wheel` args for `n` clicks (vertical: y, horizontal: x). */
export function wheelArgs(axis: 'vertical' | 'horizontal', n: number): string[] {
  const [x, y] = axis === 'vertical' ? [0, n] : [n, 0];
  return ['mousemove', '--wheel', '-x', String(x), '-y', String(y)];
}

/** The trackpad writes events to ydotoold through `sink`; the scroll slider runs `ydotool`. */
export function createPointer(sink: InputSink, run: Runner): Pointer {
  return {
    move: (dx, dy) => sink.write(moveEvents(dx, dy)),
    scroll: (dx, dy) => sink.write(wheelEvents(dx, dy)),
    button: (button, down) => sink.write(buttonEvents(button, down)),
    wheel: (axis, n) => runYdotool({ exec: run }, wheelArgs(axis, n)),
  };
}
