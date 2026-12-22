// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { Config, Page } from '@controllerdeck/protocol';
import { fakeSocket, tick } from '../state/status.fixture';

const played: string[] = [];
let soundOn = true;
vi.mock('../device/sound', () => ({
  ...Object.fromEntries(
    [
      'press',
      'shutter',
      'error',
      'claudeDone',
      'claudeNeedsInput',
      'limitHigh',
      'limitFull',
      'tick',
    ].map((n) => [n, () => void played.push(n)]),
  ),
  isOn: () => soundOn,
}));
const say = vi.fn();
const drop = vi.fn();
vi.mock('../device/voice', () => ({ say, drop }));
const said = () => say.mock.calls.map((c) => c[1] as string);
vi.mock('../net/socket', () => ({ socket: {} }));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initConfigSync } = await import('../state/config');
const { initStatusSync } = await import('../state/status');
const { loadSettings } = await import('../device/settings');
const { Grid } = await import('./Grid');
const { ClaudeAlerts } = await import('./ClaudeAlerts');

const fake = fakeSocket();
initStatusSync(fake.socket);
const config = initConfigSync({
  send: () => true,
  onMessage: () => () => {},
  onState: () => () => {},
});
fake.helloOk();

/** The PC's clock; it is two hours ahead of the phone's. */
const PC = Date.UTC(2026, 11, 22, 12);
const HOUR = 3_600_000;
const vibrate = vi.fn();
const felt = () => vibrate.mock.calls.map((c) => c[0] as unknown);

// Once for the whole file: the alerts of one test must stay in the past for the next one.
beforeAll(() => void vi.useFakeTimers());
afterAll(() => void vi.useRealTimers());
beforeEach(() => {
  vi.setSystemTime(PC - 2 * HOUR);
  // A new connection measures the PC's clock again.
  fake.drop();
  fake.reopen();
  fake.helloOk();
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
});
afterEach(async () => {
  cleanup();
  await act(tick);
  // Also ends the group, for the next test.
  vi.advanceTimersByTime(10_000);
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'userActivation');
  config.setState({ draft: null });
  localStorage.clear();
  played.length = 0;
  soundOn = true;
  vibrate.mockReset();
  say.mockReset();
  drop.mockReset();
});

const page: Page = {
  id: 'p',
  name: 'p',
  grid: { cols: 3, rows: 1 },
  tiles: [0, 1, 2].map((x) => ({
    id: `c${x}`,
    type: 'status',
    pos: { x, y: 0, w: 1, h: 1 },
    props: { source: 'claude' },
  })),
};
/** The alerts alone, as on a page without a Claude tile. */
async function start(settings: object = {}, tiles = false) {
  const ui = (patch: object) => (
    <>
      {tiles && <Grid page={page} enabled={new Set(['status'])} />}
      <ClaudeAlerts settings={{ ...loadSettings(), ...patch }} />
    </>
  );
  const { rerender } = render(ui(settings));
  await act(tick);
  return async (patch: object) => {
    rerender(ui(patch));
    await act(tick);
  };
}
const reconnect = () =>
  act(async () => {
    fake.drop();
    fake.reopen();
    fake.helloOk();
    await tick();
  });
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const setVisible = (v: 'visible' | 'hidden') =>
  act(async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(v);
    document.dispatchEvent(new Event('visibilitychange'));
    await tick();
  });

const s = (id: string, state: string, extra: object = {}) => ({
  sessionId: id,
  project: id.toUpperCase(),
  state,
  message: 'secret',
  at: 1,
  ...extra,
});
const claude = (...sessions: object[]) => act(() => fake.patch('claude', { sessions }));

describe('Claude alerts: sessions', () => {
  it('done, needs input and error, each with its vibration, sound and words', async () => {
    await start();
    claude(s('a', 'working'));
    const PERMISSION = { kind: 'permission', tool: 'Bash', summary: 'rm -rf secret' };
    const QUESTION = {
      kind: 'question',
      questions: [{ question: 'secret?', multiSelect: false, options: [] }],
    };
    for (const next of [
      s('a', 'done'),
      s('a', 'needs-input', { detail: PERMISSION }),
      s('a', 'needs-input', { detail: PERMISSION, message: 'again', at: 2 }),
      s('a', 'working'),
      s('a', 'needs-input', { detail: QUESTION }),
      s('a', 'working'),
      s('a', 'needs-input', { project: '' }),
      s('a', 'idle'),
      s('a', 'error', { error: 'server_error' }),
      s('a', 'background'),
      s('a', 'error', { error: 'rate_limit' }),
    ]) {
      claude(next);
      wait(2000);
    }
    expect(felt()).toEqual([
      200,
      [80, 80, 80],
      [80, 80, 80],
      [80, 80, 80],
      [80, 80, 200],
      [80, 80, 200],
    ]);
    expect(played).toEqual([
      'claudeDone',
      'claudeNeedsInput',
      'claudeNeedsInput',
      'claudeNeedsInput',
      'error',
      'error',
    ]);
    expect(said()).toEqual([
      'Claude is done in A.',
      'Claude needs your permission in A.',
      'Claude has a question in A.',
      'Claude needs your input.',
      'Claude stopped with an error in A.',
      'Claude stopped. The plan limit is reached.',
    ]);
  });

  it('vibrates and sounds at once, and speaks when the sound has ended', async () => {
    await start();
    claude(s('a', 'working'));
    claude(s('a', 'done'));
    expect([felt(), played]).toEqual([[200], ['claudeDone']]);
    wait(399);
    expect(said()).toEqual([]);
    wait(1);
    expect(said()).toEqual(['Claude is done in A.']);
    wait(1000);
    soundOn = false;
    claude(s('a', 'working'));
    claude(s('a', 'done'));
    wait(0);
    expect(said()).toHaveLength(2);
  });

  it('alerts once with three Claude tiles on the page, over one subscription', async () => {
    const before = fake.sent.length;
    await start({}, true);
    expect(fake.sent.slice(before)).toEqual([
      { type: 'state.subscribe', keys: ['claude', 'claude.usage'] },
    ]);
    claude(s('a', 'working'));
    claude(s('a', 'done'));
    wait(5000);
    expect([felt(), played, said()]).toEqual([[200], ['claudeDone'], ['Claude is done in A.']]);
  });

  it('A needs input while B is newer: it still alerts; a new session that asks does too', async () => {
    await start();
    claude(s('b', 'working'), s('a', 'working'));
    claude(s('b', 'working'), s('a', 'needs-input'));
    wait(2000);
    claude(s('c', 'needs-input'), s('b', 'working'), s('a', 'needs-input'));
    wait(2000);
    expect(said()).toEqual(['Claude needs your input in A.', 'Claude needs your input in C.']);
    expect(played).toHaveLength(2);
    // The newest one ends: the session that is first now didn't change.
    claude(s('b', 'working'), s('a', 'needs-input'));
    claude(s('a', 'needs-input'));
    expect(played).toHaveLength(2);
  });

  it('two sessions done within a second: one vibration and sound, both said', async () => {
    await start();
    claude(s('a', 'working'), s('b', 'working'));
    claude(s('a', 'done'), s('b', 'working'));
    wait(900);
    claude(s('b', 'done'), s('a', 'done'));
    wait(3000);
    expect([felt(), played]).toEqual([[200], ['claudeDone']]);
    expect(said()).toEqual(['Claude is done in A.', 'Claude is done in B.']);
  });

  it('needs input wins over done; it is said first, then one more, then the number', async () => {
    await start();
    const ids = ['a', 'b', 'c', 'd'];
    claude(...ids.map((id) => s(id, 'working')));
    claude(s('a', 'done'), s('b', 'done'), s('c', 'done'), s('d', 'needs-input'));
    wait(5000);
    expect([felt(), played]).toEqual([[[80, 80, 80]], ['claudeNeedsInput']]);
    expect(said()).toEqual([
      'Claude needs your input in D.',
      'Claude is done in A.',
      'And 2 more.',
    ]);
  });

  it('done right after needs input is only said; needs input right after done still plays', async () => {
    await start();
    claude(s('a', 'working'), s('b', 'working'));
    claude(s('a', 'needs-input'), s('b', 'working'));
    wait(500);
    claude(s('a', 'needs-input'), s('b', 'done'));
    expect(played).toEqual(['claudeNeedsInput']);
    wait(5000);
    claude(s('a', 'done'), s('b', 'done'));
    wait(500);
    claude(s('a', 'done'), s('b', 'needs-input'));
    expect(played).toEqual(['claudeNeedsInput', 'claudeDone', 'claudeNeedsInput']);
  });

  it('a plan limit that stops several sessions is said once', async () => {
    await start();
    claude(s('a', 'working'), s('b', 'working'));
    claude(s('a', 'error', { error: 'rate_limit' }), s('b', 'error', { error: 'rate_limit' }));
    wait(5000);
    expect(said()).toEqual(['Claude stopped. The plan limit is reached.']);
  });

  it('a sentence is dropped when the state changed before it was said', async () => {
    await start();
    claude(s('a', 'working'));
    claude(s('a', 'needs-input'));
    wait(200);
    claude(s('a', 'working'));
    wait(5000);
    expect(said()).toEqual([]);
    // Behind another one in the voice's own queue.
    expect(drop).toHaveBeenCalledWith('claude:a');
    // A session that ends right after its turn is still done.
    claude(s('a', 'done'));
    claude();
    wait(5000);
    expect(said()).toEqual(['Claude is done in A.']);
  });

  it('says titles when there are several sessions, unless they are switched off', async () => {
    const update = await start();
    const two = (state: string, title = 'Fix login bug.') => [
      s('a', state, { title, project: 'Deck' }),
      s('b', 'working', { title: 'Deck 2', project: 'Deck' }),
    ];
    const next = (...sessions: object[]) => {
      claude(...two('working'));
      claude(...sessions);
      wait(5000);
      return said().at(-1);
    };
    claude(...two('working'));
    expect(next(...two('done'))).toBe('Claude is done: Fix login bug.');
    expect(next(...two('needs-input', 'Phone controller'))).toBe(
      'Claude needs your input: Phone controller.',
    );
    // The voice is English.
    expect(next(...two('done', 'תיקון באג'))).toBe('Claude is done in Deck.');
    // Alone, the project is enough.
    expect(next(two('done')[0]!)).toBe('Claude is done in Deck.');
    await update({ sayTitles: false });
    expect(next(...two('done'))).toBe('Claude is done in Deck.');
  });

  it('old saved settings load, with titles on', () => {
    localStorage.setItem('controllerdeck.settings', JSON.stringify({ voiceVolume: 30 }));
    expect(loadSettings()).toMatchObject({ voiceVolume: 30, sayTitles: true, alertDone: true });
  });

  it('"no news" and a removed session are silent; what comes after "no news" is not', async () => {
    await start();
    claude(s('a', 'working'), s('b', 'working'), s('c', 'done'));
    claude(s('a', 'working', { quiet: true }), s('b', 'working', { quiet: true }));
    claude(s('a', 'working'), s('b', 'working', { quiet: true }));
    wait(5000);
    expect([felt(), played, said()]).toEqual([[], [], []]);
    claude(s('a', 'working'), s('b', 'needs-input'));
    wait(5000);
    expect(said()).toEqual(['Claude needs your input in B.']);
  });

  it('nothing for the first value, after a reconnect, or after being hidden', async () => {
    await start();
    claude(s('a', 'needs-input'));
    await reconnect();
    claude(s('a', 'done'), s('b', 'needs-input'));
    await setVisible('hidden');
    expect(fake.sent.at(-1)).toMatchObject({ type: 'state.unsubscribe' });
    await setVisible('visible');
    claude(s('a', 'error'));
    wait(5000);
    expect([felt(), played, said()]).toEqual([[], [], []]);
  });

  it('nothing while the layout is edited, nor for what changed meanwhile', async () => {
    await start();
    claude(s('a', 'working'));
    await act(async () => {
      config.setState({ draft: {} as Config });
      await tick();
    });
    expect(fake.sent.at(-1)).toEqual({
      type: 'state.unsubscribe',
      keys: ['claude', 'claude.usage'],
    });
    claude(s('a', 'done'));
    await act(async () => {
      config.setState({ draft: null });
      await tick();
    });
    claude(s('a', 'done'));
    wait(5000);
    expect([felt(), played, said()]).toEqual([[], [], []]);
  });
});

describe('Claude alerts: subagents', () => {
  const agents = (states: Record<string, string>) => ({
    subagents: Object.entries(states).map(([id, state]) => ({
      id,
      type: 'Explore',
      state,
      startedAt: 1,
    })),
  });

  it('five that finish together give one soft tick and no words', async () => {
    await start();
    const ids = ['1', '2', '3', '4', '5'];
    const upTo = (n: number) =>
      agents(Object.fromEntries(ids.map((id, i) => [id, i < n ? 'done' : 'running'])));
    for (let n = 0; n <= 5; n++) {
      claude(s('a', 'working', upTo(n)));
      wait(300);
    }
    wait(5000);
    expect([felt(), played, said()]).toEqual([[30], ['tick'], []]);
  });

  it('no tick when the turn ends as well', async () => {
    await start();
    claude(s('a', 'working', agents({ 1: 'running' })));
    claude(s('a', 'working', agents({ 1: 'done' })));
    wait(1000);
    claude(s('a', 'done', agents({ 1: 'done' })));
    wait(5000);
    claude(s('a', 'working', agents({ 2: 'running' })));
    claude(s('a', 'idle', agents({ 2: 'done' })));
    wait(5000);
    expect(played).toEqual(['claudeDone']);
  });

  it('no tick for a list seen for the first time, or for one that is only gone', async () => {
    await start();
    claude(s('a', 'working', agents({ 1: 'done', 2: 'running' })));
    claude(s('a', 'working', agents({ 1: 'done' })));
    claude(s('a', 'working'), s('b', 'working', agents({ 3: 'done' })));
    await reconnect();
    claude(s('a', 'working', agents({ 2: 'done' })));
    wait(5000);
    expect(played).toEqual([]);
  });
});

describe('Claude alerts: plan limits', () => {
  const row = (percent: number, extra: object = {}) => ({
    kind: 'weekly_all',
    group: 'weekly',
    percent,
    resetsAt: PC + 50 * HOUR,
    severity: 'normal',
    active: true,
    ...extra,
  });
  const five = (percent: number, extra: object = {}) =>
    row(percent, { kind: 'session', group: 'session', resetsAt: PC + HOUR, ...extra });
  /** Sent by the PC `later` ms after `PC`. */
  const usage = (limits: object[], later = 0, at = PC + later) =>
    act(() => fake.patch('claude.usage', { state: 'ok', at, limits }, PC + later));

  it('79 → 81 → 85 → 96% gives two alerts; a reload none; a new window starts again', async () => {
    await start();
    for (const p of [79, 81, 85, 96, 97]) usage([row(p)]);
    expect(felt()).toEqual([
      [80, 60, 80],
      [200, 80, 200],
    ]);
    expect(played).toEqual(['limitHigh', 'limitFull']);
    expect(said()).toEqual(['Weekly limit at 80 percent.', 'Weekly limit at 95 percent.']);
    cleanup();
    await act(tick);
    await start();
    // The reset time moved a little: still the same window.
    usage([row(98, { resetsAt: PC + 50 * HOUR + 120_000 })]);
    await reconnect();
    usage([row(98)]);
    expect(played).toHaveLength(2);
    usage([row(82, { resetsAt: PC + 218 * HOUR })], 51 * HOUR);
    expect(said().slice(2)).toEqual(['Weekly limit at 80 percent.']);
  });

  it('the first value: one alert for the highest threshold not reported yet', async () => {
    await start();
    usage([row(96)]);
    expect(said()).toEqual(['Weekly limit at 95 percent.']);
    expect(played).toEqual(['limitFull']);
    usage([row(90)]);
    usage([row(96)]);
    expect(played).toHaveLength(1);
  });

  it('rows of one kind are told apart by their label; several come as one alert', async () => {
    await start();
    const model = (label: string, percent: number) => row(percent, { kind: 'weekly_model', label });
    usage([model('Opus', 81), model('Sonnet', 50), five(10)]);
    usage([model('Opus', 82), model('Sonnet', 95), five(80)]);
    expect(said()).toEqual([
      'Weekly Opus limit at 80 percent.',
      'Weekly Sonnet limit at 95 percent. 5 hour limit at 80 percent.',
    ]);
    expect(played).toEqual(['limitHigh', 'limitFull']);
  });

  it('a kept value whose reset time has passed on the PC is not current', async () => {
    await start();
    // By the phone's clock this window is still running.
    usage([five(100, { resetsAt: PC - HOUR })], 0, PC - 5 * HOUR);
    usage([five(3, { resetsAt: PC + 4 * HOUR })]);
    expect([felt(), played, said()]).toEqual([[], [], []]);
  });

  it('a full limit that has reset is announced, also without a new window yet', async () => {
    await start();
    usage([five(100)]);
    usage([five(100)], HOUR + 10_000);
    usage([five(0, { resetsAt: undefined })], HOUR + 300_000);
    expect(said()).toEqual(['5 hour limit at 95 percent.', 'The 5 hour limit has reset.']);
    expect(played).toEqual(['limitFull', 'tick']);
    expect(felt().at(-1)).toBe(60);
  });

  it('no reset for a limit that was not full, that fell early, or across a reconnect', async () => {
    await start();
    usage([five(99), row(100)]);
    usage([five(0, { resetsAt: PC + 6 * HOUR }), row(60)], HOUR + 10_000);
    usage([five(100, { resetsAt: PC + 6 * HOUR })], 2 * HOUR);
    await reconnect();
    usage([five(0, { resetsAt: PC + 11 * HOUR })], 6 * HOUR + 10_000);
    expect(said().filter((t) => t.includes('reset'))).toEqual([]);
  });

  it('waits for the first tap, because Chrome neither vibrates nor plays before it', async () => {
    const userActivation = { hasBeenActive: false };
    Object.defineProperty(navigator, 'userActivation', {
      value: userActivation,
      configurable: true,
    });
    await start();
    usage([row(85)]);
    expect(localStorage.length).toBe(0);
    window.dispatchEvent(new Event('pointerup'));
    wait(1000);
    expect(played).toEqual([]);
    userActivation.hasBeenActive = true;
    window.dispatchEvent(new Event('pointerup'));
    window.dispatchEvent(new Event('click'));
    wait(1000);
    expect(played).toEqual(['limitHigh']);
  });

  it('states without numbers are quiet', async () => {
    await start();
    act(() => fake.patch('claude.usage', { state: 'signed-out', at: PC }));
    act(() => fake.patch('claude.usage', { state: 'ok', at: PC, limits: [], credits: {} }));
    expect(played).toEqual([]);
  });
});

describe('Claude alerts: switches', () => {
  const EVENTS = {
    alertDone: ['claudeDone', () => claude(s('a', 'done'))],
    alertNeedsInput: ['claudeNeedsInput', () => claude(s('a', 'needs-input'))],
    alertError: ['error', () => claude(s('a', 'error'))],
    alertSubagent: [
      'tick',
      () =>
        ['running', 'done'].forEach((state) =>
          claude(
            s('a', 'working', { subagents: [{ id: '1', type: 'Explore', state, startedAt: 1 }] }),
          ),
        ),
    ],
    alertLimit: [
      'limitHigh',
      () =>
        act(() =>
          fake.patch('claude.usage', {
            state: 'ok',
            at: PC,
            limits: [{ kind: 'session', group: '', percent: 80, severity: '', active: true }],
          }),
        ),
    ],
  } as const;
  const keys = Object.keys(EVENTS) as (keyof typeof EVENTS)[];

  it.each(keys)('%s turns off exactly its own alert', async (off) => {
    await start({ [off]: false });
    claude(s('a', 'working'));
    for (const key of keys) {
      EVENTS[key][1]();
      wait(3000);
      claude(s('a', 'working'));
    }
    expect(played).toEqual(keys.filter((k) => k !== off).map((k) => EVENTS[k][0]));
    expect(felt()).toHaveLength(4);
  });

  it('the PC is asked for the usage only while limit alerts are on, and visible', async () => {
    const before = fake.sent.length;
    const update = await start({ alertLimit: false });
    expect(fake.sent.slice(before)).toEqual([{ type: 'state.subscribe', keys: ['claude'] }]);
    await update({ alertLimit: true });
    expect(fake.sent.at(-1)).toEqual({ type: 'state.subscribe', keys: ['claude.usage'] });
    await setVisible('hidden');
    expect(fake.sent.at(-1)).toMatchObject({ type: 'state.unsubscribe' });
  });

  it('settings saved before the switches existed load with all of them on', () => {
    localStorage.setItem('controllerdeck.settings', JSON.stringify({ vibration: false }));
    expect(loadSettings()).toMatchObject({
      vibration: false,
      alertDone: true,
      alertNeedsInput: true,
      alertLimit: true,
      alertSubagent: true,
      alertError: true,
    });
  });
});
