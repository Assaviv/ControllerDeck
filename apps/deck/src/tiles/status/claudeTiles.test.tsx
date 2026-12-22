// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ClaudeSession, Page, Tile } from '@controllerdeck/protocol';
import { fakeSocket, tick } from '../../state/status.fixture';

const invokeTile = vi.fn(async () => ({ type: 'result', reqId: 'x', ok: true }));
vi.mock('../../net/socket', () => ({ socket: { invokeTile } }));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initStatusSync } = await import('../../state/status');
const { Grid } = await import('../../ui/Grid');
const { StatusEditor, withSource, FOCUS_TERMINAL } = await import('./StatusEditor');
const { StatusPreview } = await import('./StatusTile');
const { ClaudePopup } = await import('../../ui/ClaudePopup');
const { claudePopupStore } = await import('../../state/claudePopup');

const fake = fakeSocket();
initStatusSync(fake.socket);
fake.helloOk();

const MIN = 60_000;
const HOUR = 60 * MIN;
/** The PC's clock is an hour ahead of this phone's. */
const PHONE = new Date(2026, 11, 22, 13, 0).getTime();
const PC = PHONE + HOUR;

const st = (id: string, props: Record<string, unknown>, extra: Partial<Tile> = {}): Tile => ({
  id,
  type: 'status',
  pos: { x: 0, y: 0, w: 1, h: 1 },
  props,
  ...extra,
});
const session = (extra: Partial<ClaudeSession> = {}): ClaudeSession => ({
  sessionId: 's1',
  state: 'working',
  project: 'Deck',
  message: '',
  at: PC,
  ...extra,
});
const full = (extra: Partial<ClaudeSession> = {}) =>
  session({
    model: 'Opus 5.6',
    effort: 'high',
    mode: 'plan',
    turnStartedAt: PC - 7 * MIN,
    context: { tokens: 124_000, window: 200_000 },
    activity: { tool: 'Edit', text: 'Editing Grid.tsx', since: PC - 3 * MIN },
    subagents: [
      { id: 'a', type: 'Explore', state: 'done', startedAt: PC - 5 * MIN, endedAt: PC - MIN },
      { id: 'b', type: 'Plan', description: 'Plan it', state: 'running', startedAt: PC - 2 * MIN },
      { id: 'c', type: 'Explore', state: 'running', startedAt: PC - 50 * MIN, quiet: true },
    ],
    background: { tasks: [{ type: 'shell', description: 'Dev server' }], nextWakeupAt: PC + HOUR },
    tokens: { input: 1e5, output: 1e5, cacheRead: 9e5, cacheWrite: 1e5, costUsd: 4.1 },
    ...extra,
  });
const row = { group: 'weekly', severity: 'normal', active: false };
const usage = (extra: Record<string, unknown> = {}) => ({
  state: 'ok',
  at: PC,
  limits: [
    { ...row, kind: 'session', group: 'session', percent: 31.4, resetsAt: PC + 90 * MIN },
    { ...row, kind: 'weekly_all', percent: 74, resetsAt: new Date(2026, 11, 25, 15).getTime() },
    { ...row, kind: 'weekly_scoped', label: 'Opus', percent: 104, active: true },
  ],
  ...extra,
});

const el = (id: string) => document.querySelector<HTMLElement>(`[data-tile="${id}"]`)!;
/** The lines of a tile, as they stand under each other. */
const lines = (id: string) => {
  const out: string[] = [];
  const walk = document.createTreeWalker(el(id), NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) out.push(walk.currentNode.textContent!);
  return out;
};
const sheet = () => screen.queryByTestId('claude-popup');
const sentKeys = (type: string) =>
  fake.sent.flatMap((m) => (m.type === type ? (m as { keys: string[] }).keys : []));

async function show(tiles: Tile[], ...sessions: ClaudeSession[]) {
  const page: Page = { id: 'p', name: 'p', grid: { cols: 6, rows: 3 }, tiles };
  render(
    <>
      <Grid page={page} />
      <ClaudePopup />
    </>,
  );
  await act(tick);
  act(() => fake.patch('claude', { sessions }, PC));
}
const patchUsage = (v: unknown) => act(() => fake.patch('claude.usage', v, PC));
async function openSheet(id: string | null) {
  act(() => claudePopupStore.getState().open(id));
  await act(tick);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(PHONE);
  // A new connection, so the clock is measured again.
  fake.helloOk();
  fake.sent.length = 0;
});
afterEach(async () => {
  act(() => claudePopupStore.getState().close());
  cleanup();
  await act(tick);
  invokeTile.mockClear();
  vi.useRealTimers();
});

describe('Claude tiles: one fact each', () => {
  it('context as text, big number and bar', async () => {
    await show(
      ['text', 'big-number', 'bar'].map((format) =>
        st(format, { source: 'claude.context', format }),
      ),
      full(),
    );
    expect(lines('text')).toEqual(['Context', '62%', '124k of 200k']);
    expect(lines('big-number')).toEqual(['62%', 'Context']);
    expect(lines('bar')).toEqual(['Context', '62%', 'Context, 62 percent']);
    expect(el('bar').querySelector<HTMLElement>('[data-testid="level-bar"]')!.style.width).toBe(
      '62%',
    );
    // What a screen reader gets: the visible caption and number are hidden from it.
    expect(el('bar').querySelector('[aria-hidden]')!.textContent).toBe('Context62%');
  });

  it('no window size: the tokens and never a percentage, in every look', async () => {
    await show(
      ['text', 'big-number', 'bar'].map((format) =>
        st(format, { source: 'claude.context', format }),
      ),
      full({ context: { tokens: 124_000 } }),
    );
    expect(lines('text')).toEqual(['Context', '124k tokens']);
    expect(lines('big-number')).toEqual(['124k', 'Context']);
    expect(lines('bar')).toEqual(['Context', '124k tokens']);
  });

  it('compaction, and the colours from 80 and 95 percent', async () => {
    await show(
      [st('t', { source: 'claude.context', format: 'bar' })],
      full({ context: { tokens: 1000, window: 200_000, compaction: 'running' } }),
    );
    expect(lines('t')).toEqual(['Context', 'Compacting…']);
    const level = (tokens: number) => {
      act(() =>
        fake.patch('claude', { sessions: [full({ context: { tokens, window: 1000 } })] }, PC),
      );
      return el('t').querySelector('[data-testid="level-bar"]')!.getAttribute('data-level');
    };
    expect([level(790), level(800), level(944), level(950)]).toEqual([
      'normal',
      'high',
      'high',
      'full',
    ]);
    act(() => fake.patch('claude', { sessions: [full({ context: { compaction: 'done' } })] }, PC));
    expect(lines('t')).toEqual(['Context', 'Compacted']);
  });

  it('agents and tokens', async () => {
    await show(
      [
        st('a', { source: 'claude.agents' }),
        st('A', { source: 'claude.agents', format: 'big-number' }),
        st('t', { source: 'claude.tokens' }),
        st('T', { source: 'claude.tokens', format: 'big-number' }),
      ],
      full(),
    );
    expect(lines('a')).toEqual(['Agents', '1 working', '1 no news', '1 done']);
    expect(lines('A')).toEqual(['1', 'Agents']);
    expect(lines('t')).toEqual(['Tokens', '1.2M tokens', 'about $4.10']);
    expect(lines('T')).toEqual(['1.2M', 'Tokens']);
  });

  it("activity counts with the PC's clock, and only while visible", async () => {
    await show(
      [st('t', { source: 'claude.activity' })],
      full({ activity: { tool: 'Edit', text: 'Editing Grid.tsx', since: PC - 58_000 } }),
    );
    expect(lines('t')).toEqual(['Activity', 'Editing Grid.tsx', '58 s']);
    act(() => void vi.advanceTimersByTime(3000));
    expect(lines('t')).toEqual(['Activity', 'Editing Grid.tsx', '1 min']);
    const setVis = (v: string) => {
      Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
    };
    setVis('hidden');
    expect(vi.getTimerCount()).toBe(0);
    setVis('visible');
    expect(vi.getTimerCount()).toBe(1);
  });

  it('a late message does not move the clock back', async () => {
    const s = full({ activity: { tool: 'Edit', text: 'Editing', since: PC - 30_000 } });
    await show([st('t', { source: 'claude.activity' })], s);
    act(() => fake.patch('claude', { sessions: [s] }, PC - 20_000));
    expect(lines('t')).toEqual(['Activity', 'Editing', '30 s']);
  });

  it('activity falls back to the state', async () => {
    await show(
      [st('t', { source: 'claude.activity' })],
      full({ state: 'needs-input', turnStartedAt: undefined }),
    );
    expect(lines('t')).toEqual(['Activity', 'Needs input']);
  });

  it('missing fields give a dash, never "undefined" or a zero', async () => {
    const sources = ['context', 'agents', 'activity', 'tokens'];
    await show(
      sources.map((s) => st(s, { source: `claude.${s}` })),
      session(),
    );
    expect(sources.map(lines)).toEqual([
      ['Context', '—'],
      ['Agents', 'None'],
      ['Activity', 'Working…'],
      ['Tokens', '—'],
    ]);
  });

  it('the newest session, or the newest of a chosen project', async () => {
    await show(
      [
        st('n', { source: 'claude.context' }),
        st('p', { source: 'claude.context', project: 'Other' }),
        st('g', { source: 'claude.context', project: 'Gone' }),
      ],
      full(),
      full({ sessionId: 's2', project: 'Other', context: { tokens: 10, window: 100 } }),
      full({ sessionId: 's3', project: 'Other', context: { tokens: 20, window: 100 } }),
    );
    expect(lines('n')[1]).toBe('62%');
    expect(lines('p')[1]).toBe('10%');
    expect(lines('g')).toEqual(['Context', 'No session']);
  });

  it('never vibrates', async () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    await show(
      ['context', 'agents', 'activity', 'tokens'].map((s) => st(s, { source: `claude.${s}` })),
      full(),
    );
    act(() => fake.patch('claude', { sessions: [full({ state: 'needs-input' })] }, PC));
    act(() => fake.patch('claude', { sessions: [full({ state: 'done' })] }, PC));
    expect(vibrate).not.toHaveBeenCalled();
  });
});

describe('Claude usage tile', () => {
  const tiles = [
    st('w', { source: 'claude.usage' }),
    st('5', { source: 'claude.usage', limit: '5h', format: 'big-number' }),
    st('t', { source: 'claude.usage', limit: 'tightest', format: 'bar' }),
  ];

  it('the week by default, 5 hours, or the row marked as active; over 100 only the bar stops', async () => {
    await show(tiles);
    expect(lines('w')).toEqual(['Week', '—']);
    patchUsage(usage());
    expect(lines('w')).toEqual(['Week', '74%', 'resets Fri 15:00']);
    expect(lines('5')).toEqual(['31%', '5 hours']);
    expect(lines('t')).toEqual(['Week · Opus', '104%', 'Week · Opus, 104 percent']);
    expect(el('t').querySelector<HTMLElement>('[data-testid="level-bar"]')!.style.width).toBe(
      '100%',
    );
  });

  it('an old value says from when, in every look', async () => {
    await show(tiles);
    patchUsage(usage({ at: PC - 61 * MIN }));
    for (const id of ['w', '5', 't']) expect(lines(id).at(-1)).toBe('from 12:59');
    patchUsage(usage({ at: PC - 59 * MIN }));
    for (const id of ['w', '5', 't']) expect(lines(id).at(-1)).not.toContain('from');
  });

  it('a limit whose reset time has passed shows no number', async () => {
    await show(tiles);
    const passed = { ...row, kind: 'weekly_all', percent: 99, resetsAt: PC - MIN, active: true };
    patchUsage(usage({ limits: [passed, { ...row, kind: 'session', percent: 12 }] }));
    expect(lines('w')).toEqual(['Week', 'Was reset']);
    // The tightest of those that still count.
    expect(lines('t')).toEqual(['5 hours', '12%', '5 hours, 12 percent']);
  });

  it('says why there is no number', async () => {
    await show(tiles);
    for (const [state, text] of [
      ['signed-out', 'Not signed in'],
      ['no-limits', 'No plan limits'],
      ['unavailable', 'Not available'],
      ['no-cli', 'Needs the Claude Code command line'],
    ]) {
      patchUsage({ state, at: PC });
      expect(lines('w')).toEqual(['Week', text]);
    }
    patchUsage(usage({ limits: [] }));
    expect(lines('w')).toEqual(['Week', 'No plan limits']);
    patchUsage(usage({ limits: [{ ...row, kind: 'session', percent: 1 }] }));
    expect(lines('w')).toEqual(['Week', 'Not in your plan']);
  });
});

describe('Claude tiles: tap', () => {
  it('opens the sheet for its session without an action; runs its action otherwise', async () => {
    await show(
      [
        st('a', { source: 'claude.context', project: 'Other' }),
        st('b', { source: 'claude.context' }, { action: FOCUS_TERMINAL }),
      ],
      full(),
      full({ sessionId: 's2', project: 'Other' }),
    );
    fireEvent.click(el('b'));
    await act(async () => {});
    expect(invokeTile).toHaveBeenCalledTimes(1);
    expect(sheet()).toBeNull();
    fireEvent.click(el('a'));
    expect(screen.getByRole('dialog', { name: 'Claude · Other' })).toBeTruthy();
    expect(invokeTile).toHaveBeenCalledTimes(1);
  });

  it('the usage tile opens it on the newest session, and stays there', async () => {
    await show([st('u', { source: 'claude.usage' })]);
    fireEvent.click(el('u'));
    await act(tick);
    act(() => fake.patch('claude', { sessions: [full()] }, PC));
    expect(claudePopupStore.getState().sessionId).toBe('s1');
    const other = full({ sessionId: 's2', project: 'Other' });
    act(() => fake.patch('claude', { sessions: [other, full()] }, PC));
    expect(screen.getByRole('dialog', { name: 'Claude · Deck' })).toBeTruthy();
  });

  it('the present Claude tile still opens nothing unless Claude asks', async () => {
    await show([st('c', { source: 'claude' })], full());
    fireEvent.click(el('c'));
    expect(sheet()).toBeNull();
  });
});

describe('Claude detail sheet', () => {
  it('shows every part in order, the question first', async () => {
    await show(
      [],
      full({ state: 'needs-input', detail: { kind: 'permission', tool: 'Bash', summary: 'ls' } }),
    );
    await openSheet('s1');
    act(() =>
      fake.patch(
        'claude',
        {
          sessions: [
            full({
              state: 'needs-input',
              detail: { kind: 'permission', tool: 'Bash', summary: 'ls' },
            }),
          ],
        },
        PC,
      ),
    );
    patchUsage(usage({ credits: { used: 320, limit: 5000, currency: 'USD' } }));
    const text = sheet()!.textContent;
    const parts = [
      'Opus 5.6 · high effort · Plan mode',
      'Wants to use Bash',
      'Needs input',
      'Context62%124k of 200k tokens',
      'Plan usage',
      '5 hours31%',
      'Week · Opus104%',
      'Usage credits$3.20 of $50.00 used',
      'Subagents',
      'PlanPlan it2 min',
      'no news',
      'done in 4 min',
      'In the background',
      'Dev server',
      'Next wake-up at 15:00',
      'Tokens1.2M used',
      'About $4.10 Estimated, not your bill',
    ];
    const at = parts.map((p) => text.indexOf(p));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    const bar = screen.getByRole('meter', { name: 'Context' });
    expect(bar.getAttribute('aria-valuetext')).toBe('62 percent');
  });

  it('leaves out every part without data, with its heading', async () => {
    await show([], session());
    await openSheet('s1');
    act(() => fake.patch('claude', { sessions: [session()] }, PC));
    expect(sheet()!.textContent).toBe('Working…');
  });

  it('asks for the plan usage only while it is open', async () => {
    await show([st('c', { source: 'claude.context' })], full());
    expect(sentKeys('state.subscribe')).toEqual(['claude']);
    await openSheet('s1');
    expect(sentKeys('state.subscribe')).toEqual(['claude', 'claude.usage']);
    act(() => claudePopupStore.getState().close());
    await act(tick);
    expect(sentKeys('state.unsubscribe')).toEqual(['claude.usage']);
  });

  it('8 sessions: one button each, numbered per project, waiting ones first', async () => {
    const all = Array.from({ length: 8 }, (_, i) =>
      full({
        sessionId: `s${i}`,
        project: i < 2 ? 'Deck' : i === 7 ? 'פרויקט' : `p${i}`,
        state: i === 7 ? 'needs-input' : 'working',
      }),
    );
    await show([st('c', { source: 'claude.context' })], ...all);
    fireEvent.click(el('c'));
    const names = () =>
      [...screen.getByRole('group', { name: 'Sessions' }).querySelectorAll('button')].map(
        (b) => b.textContent,
      );
    expect(names()).toEqual(['פרויקט', 'Deck', 'Deck 2', 'p2', 'p3', 'p4', 'p5', 'p6']);
    expect(screen.getAllByRole('img', { name: 'needs input' })).toHaveLength(1);
    // Events change the daemon's order, not the buttons'.
    act(() => fake.patch('claude', { sessions: [...all].reverse() }, PC));
    expect(names().slice(0, 3)).toEqual(['פרויקט', 'Deck', 'Deck 2']);
    fireEvent.click(screen.getByRole('button', { name: 'p5' }));
    expect(screen.getByRole('dialog', { name: 'Claude · p5' })).toBeTruthy();
  });

  it('16 running subagents are all there, running ones before finished ones', async () => {
    const agent = (i: number, state: 'running' | 'done') => ({
      id: `${state}${i}`,
      type: `${state}-${i}`,
      state,
      startedAt: PC - MIN,
    });
    const subagents = [
      ...Array.from({ length: 8 }, (_, i) => agent(i, 'done')),
      ...Array.from({ length: 16 }, (_, i) => agent(i, 'running')),
    ];
    await show([st('c', { source: 'claude.agents' })], full({ subagents }));
    expect(lines('c')).toEqual(['Agents', '16 working', '8 done']);
    fireEvent.click(el('c'));
    const items = [...sheet()!.querySelectorAll('li')].map((l) => l.textContent);
    expect(items.slice(0, 24).filter((t) => t.startsWith('running'))).toHaveLength(16);
    expect(items[16]).toContain('done-0');
  });

  it('stays open when a question is answered, unless it was opened for it', async () => {
    const asks = full({ state: 'needs-input', message: 'Claude has a question' });
    await show([st('n', { source: 'claude.context' }), st('c', { source: 'claude' })], asks);
    fireEvent.click(el('n'));
    expect(sheet()!.textContent).toContain('Claude has a question');
    act(() => fake.patch('claude', { sessions: [full()] }, PC));
    expect(sheet()!.textContent).toContain('Working…');
    act(() => claudePopupStore.getState().close());

    act(() => fake.patch('claude', { sessions: [asks] }, PC));
    fireEvent.click(el('c'));
    expect(sheet()!.textContent).toContain('Claude has a question');
    act(() => fake.patch('claude', { sessions: [full()] }, PC));
    expect(sheet()).toBeNull();
  });

  it('says that the session has ended, or that there is none', async () => {
    await show([st('c', { source: 'claude.context' })], full());
    fireEvent.click(el('c'));
    act(() => fake.patch('claude', { sessions: [] }, PC));
    expect(sheet()!.textContent).toBe('This session has ended.');
    act(() => claudePopupStore.getState().close());
    fireEvent.click(el('c'));
    expect(sheet()!.textContent).toBe('No Claude session.');
  });
});

describe('Claude tiles: editor', () => {
  it('previews show made-up values and ask the PC for nothing', async () => {
    render(<StatusPreview tile={st('p', { source: 'claude.context', project: 'Mine' })} />);
    render(<StatusPreview tile={st('p', { source: 'claude.usage' })} />);
    render(<StatusPreview tile={st('p', { source: 'claude.activity' })} />);
    await act(tick);
    for (const text of ['62%', '74%', '3 min']) expect(screen.getByText(text)).toBeTruthy();
    expect(fake.sent).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('picks a running project, and keeps one that is not running', async () => {
    const onChange = vi.fn();
    render(
      <StatusEditor
        tile={st('a', { source: 'claude.context', format: 'bar', project: 'Gone' })}
        onChange={onChange}
      />,
    );
    await act(tick);
    act(() => fake.patch('claude', { sessions: [full(), full({ sessionId: 's2' })] }, PC));
    expect(screen.getByRole('button', { name: 'Gone' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Deck' }));
    expect(onChange).toHaveBeenLastCalledWith({
      props: { source: 'claude.context', format: 'bar', project: 'Deck' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Newest' }));
    expect(onChange).toHaveBeenLastCalledWith({
      props: { source: 'claude.context', format: 'bar' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Claude tokens' }));
    expect(onChange).toHaveBeenLastCalledWith({
      props: { source: 'claude.tokens', format: 'text', project: 'Gone' },
    });
  });

  it('usage has a limit and no session', () => {
    const onChange = vi.fn();
    render(<StatusEditor tile={st('a', { source: 'claude.usage' })} onChange={onChange} />);
    expect(screen.queryByRole('button', { name: 'Newest' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Week' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'The tightest' }));
    expect(onChange).toHaveBeenLastCalledWith({
      props: { source: 'claude.usage', format: 'text', limit: 'tightest' },
    });
  });

  it('drops settings of the source before, and the prefilled terminal action', () => {
    expect(withSource({ source: 'claude.context', project: 'x' }, 'sys.cpu')).toEqual({
      source: 'sys.cpu',
      format: 'text',
    });
    expect(withSource({ source: 'claude.context', project: 'x' }, 'claude.usage')).toEqual({
      source: 'claude.usage',
      format: 'text',
    });
    const onChange = vi.fn();
    render(
      <StatusEditor
        tile={st('a', { source: 'claude' }, { action: FOCUS_TERMINAL })}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Claude usage' }));
    expect(onChange).toHaveBeenLastCalledWith({
      props: { source: 'claude.usage', format: 'text' },
      action: undefined,
    });
  });
});
