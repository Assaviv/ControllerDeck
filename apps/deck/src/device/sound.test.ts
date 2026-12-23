// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let editing = false;
vi.mock('../state/config', () => ({ isEditing: () => editing }));
const sound = await import('./sound');

/** An audio node: records its connections, and accepts any envelope call. */
class FakeNode {
  outputs: FakeNode[] = [];
  gain = {
    value: 1,
    setValueAtTime: () => {},
    linearRampToValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
  };
  frequency = { value: 0 };
  /** When it stops, for sources (s). */
  end = 0;
  connect(to: FakeNode) {
    this.outputs.push(to);
    return to;
  }
  disconnect() {
    this.outputs = [];
  }
}

class FakeContext {
  static all: FakeContext[] = [];
  /** The page has had a user activation (Chrome's sticky activation). */
  static activated = false;
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  currentTime = 0;
  sampleRate = 1000;
  destination = new FakeNode();
  master: FakeNode | null = null;
  sources: FakeNode[] = [];
  private waiting: (() => void)[] = [];
  constructor() {
    FakeContext.all.push(this);
  }
  createGain() {
    const n = new FakeNode();
    this.master ??= n;
    return n;
  }
  createBiquadFilter = () => new FakeNode();
  createBuffer = (_: number, length: number, rate: number) => ({
    duration: length / rate,
    getChannelData: () => new Float32Array(length),
  });
  createOscillator() {
    const n = new FakeNode();
    this.sources.push(n);
    return Object.assign(n, { start: () => {}, stop: (t: number) => (n.end = t) });
  }
  createBufferSource() {
    const n = Object.assign(new FakeNode(), { buffer: { duration: 0 } });
    this.sources.push(n);
    return Object.assign(n, { start: (t: number) => (n.end = t + n.buffer.duration) });
  }
  /** Like Chrome: stays pending until a resume() after an activation, and is never immediate. */
  resume() {
    return new Promise<void>((resolve) => {
      this.waiting.push(resolve);
      if (!FakeContext.activated) return;
      queueMicrotask(() => {
        this.state = 'running';
        this.waiting.splice(0).forEach((r) => r());
      });
    });
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
}

/** Sources that reach the speakers right now. */
function heard(ctx = FakeContext.all.at(-1)): number {
  const reaches = (n: FakeNode): boolean => n === ctx?.destination || n.outputs.some(reaches);
  return ctx?.sources.filter(reaches).length ?? 0;
}
const settle = () => new Promise((r) => setTimeout(r));
const fire = (type: string) => window.dispatchEvent(new Event(type));
/** A finger tap up to the click: only the pointerup is an activation. */
function tap() {
  fire('pointerdown');
  FakeContext.activated = true;
  fire('pointerup');
}
async function ready() {
  tap();
  await settle();
}
const setVisible = (v: 'visible' | 'hidden') =>
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(v);

sound.initSound();

beforeEach(() => {
  vi.stubGlobal('AudioContext', FakeContext);
  FakeContext.all = [];
  FakeContext.activated = false;
  editing = false;
  sound.setEffectsVolume(50);
});
afterEach(() => {
  sound.setEffectsVolume(0);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sound engine', () => {
  it('is a no-op without Web Audio', () => {
    vi.stubGlobal('AudioContext', undefined);
    tap();
    expect(() => (sound.press(), sound.preview(80))).not.toThrow();
  });

  it('plays the very first press, though the context is still starting', async () => {
    tap();
    sound.press();
    expect(FakeContext.all).toHaveLength(1);
    expect(FakeContext.all[0]!.state).toBe('suspended');
    await settle();
    expect(heard()).toBeGreaterThan(0);
  });

  it('drops sounds before the first gesture, and stale ones while the context waits', async () => {
    sound.claudeDone();
    expect(FakeContext.all).toHaveLength(0);
    // A finger down (a long hold) is no activation yet: the context can't start.
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    fire('pointerdown');
    sound.claudeDone();
    now.mockReturnValue(3000);
    FakeContext.activated = true;
    fire('pointerup');
    await settle();
    expect(FakeContext.all[0]!.state).toBe('running');
    expect(heard()).toBe(0);
  });

  it('creates no context at volume 0; the release preview starts one', async () => {
    sound.setEffectsVolume(0);
    await ready();
    sound.press();
    expect(FakeContext.all).toHaveLength(0);
    sound.preview(40);
    await settle();
    expect(heard()).toBeGreaterThan(0);
    expect(FakeContext.all[0]!.master!.gain.value).toBeCloseTo(0.16);
  });

  it('closes the context when the volume goes to 0', async () => {
    await ready();
    sound.setEffectsVolume(0);
    sound.press();
    expect(FakeContext.all[0]!.state).toBe('closed');
    expect(FakeContext.all[0]!.sources).toHaveLength(0);
  });

  it('ten fast presses are never louder than one', async () => {
    await ready();
    sound.press();
    const one = heard();
    for (let i = 0; i < 9; i++) sound.press();
    expect(heard()).toBe(one);
    // Another sound does play next to it.
    sound.error();
    expect(heard()).toBeGreaterThan(one);
  });

  it('is silent in edit mode and while the app is hidden', async () => {
    await ready();
    editing = true;
    sound.press();
    editing = false;
    setVisible('hidden');
    sound.claudeDone();
    expect(heard()).toBe(0);
    setVisible('visible');
    sound.claudeDone();
    expect(heard()).toBeGreaterThan(0);
  });

  it.each([
    'press',
    'shutter',
    'error',
    'claudeDone',
    'claudeNeedsInput',
    'limitHigh',
    'limitFull',
    'tick',
    'pageTurn',
  ] as const)('%s lasts under 400 ms', async (name) => {
    await ready();
    sound[name]();
    const ends = FakeContext.all[0]!.sources.map((s) => s.end);
    expect(ends.length).toBeGreaterThan(0);
    expect(Math.max(...ends)).toBeLessThan(0.4);
  });
});
