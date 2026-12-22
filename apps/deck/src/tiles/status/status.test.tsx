// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TILE_TYPES, type Page, type Tile } from '@controllerdeck/protocol';
import { fakeSocket, tick } from '../../state/status.fixture';

const invokeTile = vi.fn();
vi.mock('../../net/socket', () => ({ socket: { invokeTile } }));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initStatusSync } = await import('../../state/status');
const { focusStore } = await import('../../state/focus');
const { Grid } = await import('../../ui/Grid');
const { PageDeck } = await import('../../ui/PageDeck');
const { tileDef } = await import('../registry');
const { newTile } = await import('../../builder/AddTileSheet');
const { StatusEditor, withSource, FOCUS_TERMINAL } = await import('./StatusEditor');
const { StatusPreview } = await import('./StatusTile');
const { ClaudePopup } = await import('../../ui/ClaudePopup');
const { claudePopupStore } = await import('../../state/claudePopup');

const fake = fakeSocket();
initStatusSync(fake.socket);
fake.helloOk();

const st = (id: string, props: Record<string, unknown>, extra: Partial<Tile> = {}): Tile => ({
  id,
  type: 'status',
  pos: { x: 0, y: 0, w: 2, h: 1 },
  props,
  ...extra,
});
const page = (id: string, tiles: Tile[]): Page => ({
  id,
  name: id,
  grid: { cols: 3, rows: 2 },
  tiles,
});
const tileEl = (id: string) => document.querySelector<HTMLElement>(`[data-tile="${id}"]`)!;
const text = (id: string) => tileEl(id).textContent;

/** Renders tiles, lets them subscribe, then delivers values. */
async function show(tiles: Tile[], values: Record<string, unknown> = {}) {
  const r = render(<Grid page={page('main', tiles)} />);
  await act(tick);
  act(() => Object.entries(values).forEach(([k, v]) => fake.patch(k, v)));
  return r;
}

/** Subscribe/unsubscribe messages since the last call. */
let seen = 0;
const newMessages = () => {
  const out = fake.sent.slice(seen);
  seen = fake.sent.length;
  return out;
};

beforeEach(() => void newMessages());
afterEach(async () => {
  cleanup();
  await act(tick);
  invokeTile.mockReset();
  vi.useRealTimers();
});

describe('status tile: add-on', () => {
  it('is on by default, has an action, and a new tile is valid with no label', () => {
    const def = tileDef('status')!;
    expect(def).toMatchObject({ hasAction: true, defaultSize: { w: 2, h: 1 } });
    const t = newTile(def, { x: 0, y: 0 }, page('p', []));
    expect(t.label).toBeUndefined();
    expect(TILE_TYPES.status.propsSchema.safeParse(t.props).success).toBe(true);
    expect(t.props).toEqual({ source: 'sys.cpu', format: 'text' });
  });
});

describe('status tile: what it shows', () => {
  it('CPU: no data, then text, big number and bar', async () => {
    await show([
      st('t', { source: 'sys.cpu', format: 'text' }),
      st('b', { source: 'sys.cpu', format: 'big-number' }),
      st('r', { source: 'sys.cpu', format: 'bar' }),
    ]);
    expect(text('t')).toBe('CPU —');
    expect(tileEl('t').querySelector('[data-nodata]')).not.toBeNull();
    act(() => fake.patch('sys.cpu', { percent: 23.4 }));
    expect(text('t')).toBe('CPU 23%');
    expect(text('b')).toBe('23%CPU');
    expect(tileEl('b').querySelector('[data-testid=big-value]')!.textContent).toBe('23%');
    expect(text('r')).toBe('CPU23%');
    expect(tileEl('r').querySelector<HTMLElement>('[data-testid="status-bar"]')!.style.width).toBe(
      '23%',
    );
    expect(tileEl('t').querySelector('[data-nodata]')).toBeNull();
  });

  it('memory and volume; the label replaces the caption', async () => {
    await show(
      [
        st('m', { source: 'sys.mem' }),
        st('mb', { source: 'sys.mem', format: 'bar' }, { label: 'Box' }),
        st('v', { source: 'volume' }),
        st('vb', { source: 'volume', format: 'big-number' }),
      ],
      {
        'sys.mem': { usedBytes: Math.round(7.1 * 1024 ** 3), totalBytes: 15.5 * 1024 ** 3 },
        volume: { percent: 45, muted: false },
      },
    );
    expect(text('m')).toBe('RAM 7.1/15.5 GB');
    expect(text('mb')).toBe('Box46%');
    expect(text('v')).toBe('Vol 45%');
    expect(text('vb')).toBe('45%Vol');
    act(() => fake.patch('volume', { percent: 45, muted: true }));
    expect(text('v')).toBe('Muted');
    expect(text('vb')).toBe('MutedVol');
  });

  it('now playing: title, artist and state; nothing playing; big-number falls back to text', async () => {
    await show([st('n', { source: 'media.nowPlaying', format: 'big-number' })], {
      'media.nowPlaying': { status: 'paused', title: 'Song', artist: 'Band', player: 'spotify' },
    });
    expect(text('n')).toBe('SongBand');
    expect(tileEl('n').querySelector('[aria-label="paused"]')).not.toBeNull();
    act(() => fake.patch('media.nowPlaying', null));
    expect(text('n')).toBe('Nothing playing');
  });

  it('git: branch, dirty count, ahead/behind; detached; error', async () => {
    await show([st('g', { source: 'git', repo: '/home/u/proj' })], {
      'git:/home/u/proj': { branch: 'main', ahead: 2, behind: 1, changed: 3 },
    });
    expect(text('g')).toBe('projmain3↑2 ↓1');
    expect(tileEl('g').querySelector('[data-testid="git-dirty"]')).not.toBeNull();
    act(() => fake.patch('git:/home/u/proj', { branch: null, ahead: 0, behind: 0, changed: 0 }));
    expect(text('g')).toBe('projdetached');
    expect(tileEl('g').querySelector('[data-testid="git-dirty"]')).toBeNull();
    act(() => fake.patch('git:/home/u/proj', { error: 'Not a git repository' }));
    expect(screen.getByText('Not a git repository').className).toContain('opacity-50');
  });

  it('clock: the phone time, ticking on the minute, with no PC subscription', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(2026, 11, 21, 9, 5, 30));
    render(<Grid page={page('main', [st('c', { source: 'clock' }, { label: 'Home' })])} />);
    await act(tick);
    expect(tileEl('c').textContent).toMatch(/^Home09:05/);
    act(() => vi.advanceTimersByTime(31_000));
    expect(tileEl('c').textContent).toMatch(/^Home09:06/);
    expect(newMessages()).toEqual([]);
  });

  it('focused app: from the context message, no PC subscription', async () => {
    await show([st('w', { source: 'window.active' })]);
    expect(text('w')).toBe('Focused app—');
    act(() =>
      focusStore.getState().receive({
        type: 'context',
        shellAvailable: true,
        window: {
          id: '1',
          wmClass: 'firefox',
          appId: 'firefox.desktop',
          appName: 'Firefox',
          title: 'Docs',
          workspace: 0,
        },
      }),
    );
    expect(text('w')).toBe('Focused appFirefoxDocs');
    expect(newMessages()).toEqual([]);
    act(() => focusStore.getState().reset());
  });

  it('invalid props (git without a folder) subscribe to nothing', async () => {
    await show([st('g', { source: 'git' })]);
    expect(text('g')).toBe('Git—');
    expect(newMessages()).toEqual([]);
  });
});

describe('status tile: Claude Code', () => {
  const session = (state: string, extra: Record<string, unknown> = {}) => ({
    sessionId: 's1',
    state,
    project: 'ControllerDeck',
    message: '',
    at: 1,
    ...extra,
  });
  const claude = (...sessions: unknown[]) => ({ sessions });
  const vibrate = vi.fn();
  beforeEach(() => {
    vibrate.mockReset();
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
  });

  it('shows the newest session: coloured state, project and message', async () => {
    await show([st('c', { source: 'claude' })]);
    expect(newMessages()).toEqual([{ type: 'state.subscribe', keys: ['claude'] }]);
    expect(text('c')).toBe('Claude—');
    act(() => fake.patch('claude', claude()));
    expect(text('c')).toBe('ClaudeNo session');
    act(() =>
      fake.patch(
        'claude',
        claude(
          session('needs-input', { message: 'Claude needs your permission to use Bash' }),
          session('done', { sessionId: 's0', project: 'other' }),
        ),
      ),
    );
    expect(text('c')).toBe('ControllerDeckNeeds inputClaude needs your permission to use Bash');
    const dot = tileEl('c').querySelector('[data-testid="claude-state"]')!;
    expect(dot.getAttribute('data-state')).toBe('needs-input');
    expect(dot.className).toContain('bg-amber-400');
    act(() => fake.patch('claude', claude(session('working'))));
    expect(text('c')).toBe('ControllerDeckWorking…');
  });

  it('vibrates only when the state changes, not on the first value', async () => {
    await show([st('c', { source: 'claude' })], { claude: claude(session('needs-input')) });
    expect(vibrate).not.toHaveBeenCalled();
    act(() => fake.patch('claude', claude(session('working'))));
    expect(vibrate).not.toHaveBeenCalled();
    act(() => fake.patch('claude', claude(session('needs-input'))));
    expect(vibrate).toHaveBeenLastCalledWith([80, 80, 80]);
    // Same state again (a later notification): no second buzz.
    act(() => fake.patch('claude', claude(session('needs-input', { message: 'still', at: 2 }))));
    expect(vibrate).toHaveBeenCalledTimes(1);
    act(() => fake.patch('claude', claude(session('done'))));
    expect(vibrate).toHaveBeenLastCalledWith(200);
    // Another session becoming the newest with a new state counts as a change.
    act(() =>
      fake.patch('claude', claude(session('needs-input', { sessionId: 's2' }), session('done'))),
    );
    expect(vibrate).toHaveBeenCalledTimes(3);
  });

  it('background and error have their own text; only the later "done" vibrates', async () => {
    await show([st('c', { source: 'claude' })], { claude: claude(session('working')) });
    act(() => fake.patch('claude', claude(session('error', { error: 'rate_limit' }))));
    expect(text('c')).toBe('ControllerDeckStopped on an error');
    act(() => fake.patch('claude', claude(session('background'))));
    expect(text('c')).toBe('ControllerDeckWorking in the background');
    expect(vibrate).not.toHaveBeenCalled();
    act(() => fake.patch('claude', claude(session('done'))));
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenLastCalledWith(200);
  });

  it('a reconnect does not vibrate for the state it finds', async () => {
    await show([st('c', { source: 'claude' })], { claude: claude(session('working')) });
    act(() => fake.drop());
    expect(text('c')).toBe('Claude—');
    act(() => {
      fake.reopen();
      fake.helloOk();
    });
    await act(tick);
    act(() => fake.patch('claude', claude(session('done'))));
    expect(text('c')).toBe('ControllerDeckDone');
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('other sources never vibrate', async () => {
    await show([st('t', { source: 'sys.cpu' })], { 'sys.cpu': { percent: 1 } });
    act(() => fake.patch('sys.cpu', { percent: 2 }));
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('picking Claude Code in the editor prefills "focus the terminal" only without an action', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <StatusEditor tile={st('a', { source: 'sys.cpu', format: 'bar' })} onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Claude Code' }));
    expect(onChange).toHaveBeenLastCalledWith({
      props: { source: 'claude', format: 'text' },
      action: FOCUS_TERMINAL,
    });
    expect(FOCUS_TERMINAL).toEqual({
      connector: 'window.focus-app',
      params: { app: 'org.gnome.Ptyxis' },
    });
    const own = { connector: 'web.open', params: {} };
    rerender(
      <StatusEditor tile={st('a', { source: 'sys.cpu' }, { action: own })} onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Claude Code' }));
    expect(onChange).toHaveBeenLastCalledWith({ props: { source: 'claude', format: 'text' } });
  });
});

describe('status tile: Claude needs-input popup', () => {
  const asking = (extra: Record<string, unknown> = {}) => ({
    sessionId: 's1',
    state: 'needs-input',
    project: 'ControllerDeck',
    message: 'Claude needs your permission to use Bash',
    at: 1,
    ...extra,
  });
  const claude = (...sessions: unknown[]) => ({ sessions });
  const FOCUS = { connector: 'window.focus-app', params: { app: 'code' } };
  const popup = () => document.querySelector('[data-testid="claude-popup"]');

  /** The tile in a grid plus the app-level popup, like App renders them. */
  async function showWithPopup(tile: Tile, value: unknown) {
    render(
      <>
        <Grid page={page('main', [tile])} />
        <ClaudePopup />
      </>,
    );
    await act(tick);
    act(() => fake.patch('claude', value));
  }
  afterEach(() => claudePopupStore.getState().close());

  it('a tap runs the action and shows the command; closes when Claude goes back to work', async () => {
    invokeTile.mockResolvedValue({ type: 'result', reqId: 'x', ok: true });
    const detail = {
      kind: 'permission',
      tool: 'Bash',
      summary: 'rm -rf node_modules',
      description: 'Clean install',
    };
    await showWithPopup(
      st('c', { source: 'claude' }, { action: FOCUS }),
      claude(asking({ detail })),
    );
    expect(popup()).toBeNull();
    fireEvent.click(tileEl('c'));
    await act(async () => {});
    expect(invokeTile).toHaveBeenCalledWith('c', expect.any(Number));
    const dialog = screen.getByRole('dialog', { name: 'Claude · ControllerDeck' });
    expect(dialog.textContent).toContain('Wants to use Bash');
    expect(screen.getByTestId('claude-summary').textContent).toBe('rm -rf node_modules');
    expect(dialog.textContent).toContain('Clean install');
    // A later notification for the same prompt keeps it open.
    act(() => fake.patch('claude', claude(asking({ detail, message: 'Hey', at: 2 }))));
    expect(popup()).not.toBeNull();
    act(() => fake.patch('claude', claude(asking({ state: 'working', message: '' }))));
    expect(popup()).toBeNull();
    expect(claudePopupStore.getState().sessionId).toBeNull();
  });

  it('shows the questions and options as a list, not buttons', async () => {
    const detail = {
      kind: 'question',
      questions: [
        {
          header: 'Framework',
          question: 'Which framework?',
          multiSelect: false,
          options: [{ label: 'React', description: 'Component library' }, { label: 'Vue' }],
        },
      ],
    };
    await showWithPopup(st('c', { source: 'claude' }), claude(asking({ detail })));
    fireEvent.click(tileEl('c'));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Framework');
    expect(dialog.textContent).toContain('Which framework?');
    expect(dialog.textContent).toContain('React — Component library');
    expect(dialog.textContent).toContain('Vue');
    // Only the ✕ and Close: options are not buttons.
    const buttons = [...dialog.querySelectorAll('button')].map(
      (b) => b.getAttribute('aria-label') ?? b.textContent,
    );
    expect(buttons).toEqual(['Close', 'Close']);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[1]!);
    expect(popup()).toBeNull();
  });

  it('falls back to the notification message without a detail', async () => {
    await showWithPopup(st('c', { source: 'claude' }), claude(asking()));
    fireEvent.click(tileEl('c'));
    expect(popup()!.textContent).toContain('Claude needs your permission to use Bash');
  });

  it('no popup in other states or for other sources', async () => {
    invokeTile.mockResolvedValue({ type: 'result', reqId: 'x', ok: true });
    await showWithPopup(
      st('c', { source: 'claude' }, { action: FOCUS }),
      claude(asking({ state: 'working', message: '' })),
    );
    fireEvent.click(tileEl('c'));
    await act(async () => {});
    expect(invokeTile).toHaveBeenCalled();
    expect(popup()).toBeNull();
    expect(claudePopupStore.getState().sessionId).toBeNull();
  });
});

describe('status tile: subscriptions follow what is on screen', () => {
  it('subscribes on mount, unsubscribes when the last tile goes', async () => {
    const r = await show([
      st('a', { source: 'sys.cpu' }),
      st('b', { source: 'sys.cpu', format: 'bar' }, { pos: { x: 2, y: 0, w: 1, h: 1 } }),
    ]);
    expect(newMessages()).toEqual([{ type: 'state.subscribe', keys: ['sys.cpu'] }]);
    r.rerender(<Grid page={page('main', [st('a', { source: 'sys.cpu' })])} />);
    await act(tick);
    expect(newMessages()).toEqual([]);
    r.unmount();
    await act(tick);
    expect(newMessages()).toEqual([{ type: 'state.unsubscribe', keys: ['sys.cpu'] }]);
  });

  it('only the page shown subscribes; switching pages moves the subscription', async () => {
    const pages = [
      page('one', [st('c', { source: 'sys.cpu' })]),
      page('two', [st('m', { source: 'sys.mem' })]),
    ];
    const deck = (index: number) => (
      <PageDeck pages={pages} index={index} onIndex={() => {}} render={(p) => <Grid page={p} />} />
    );
    const r = render(deck(0));
    await act(tick);
    expect(newMessages()).toEqual([{ type: 'state.subscribe', keys: ['sys.cpu'] }]);
    r.rerender(deck(1));
    await act(tick);
    expect(newMessages()).toEqual([
      { type: 'state.unsubscribe', keys: ['sys.cpu'] },
      { type: 'state.subscribe', keys: ['sys.mem'] },
    ]);
  });

  it('a hidden app unsubscribes and subscribes again when back', async () => {
    await show([st('c', { source: 'sys.cpu' })]);
    newMessages();
    const setVis = (v: string) => {
      Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
    };
    setVis('hidden');
    await act(tick);
    expect(newMessages()).toEqual([{ type: 'state.unsubscribe', keys: ['sys.cpu'] }]);
    setVis('visible');
    await act(tick);
    expect(newMessages()).toEqual([{ type: 'state.subscribe', keys: ['sys.cpu'] }]);
  });

  it('the editor preview subscribes to nothing', async () => {
    render(<StatusPreview tile={st('p', { source: 'sys.cpu', format: 'big-number' })} />);
    await act(tick);
    expect(screen.getByText('—')).toBeTruthy();
    expect(newMessages()).toEqual([]);
  });
});

describe('status tile: tap', () => {
  it('runs its action like a Button', async () => {
    invokeTile.mockResolvedValueOnce({ type: 'result', reqId: 'x', ok: true });
    await show([st('a', { source: 'sys.cpu' }, { action: { connector: 'web.open', params: {} } })]);
    fireEvent.click(tileEl('a'));
    expect(tileEl('a').getAttribute('data-flash')).toBe('busy');
    await act(async () => {});
    expect(invokeTile).toHaveBeenCalledWith('a', expect.any(Number));
    expect(tileEl('a').getAttribute('data-flash')).toBe('ok');
  });

  it('flow.page switches page on the phone', async () => {
    const onNavigate = vi.fn(() => true);
    render(
      <Grid
        page={page('main', [
          st(
            'a',
            { source: 'clock' },
            { action: { connector: 'flow.page', params: { pageId: 'x' } } },
          ),
        ])}
        onNavigate={onNavigate}
      />,
    );
    fireEvent.click(tileEl('a'));
    expect(onNavigate).toHaveBeenCalledWith({ pageId: 'x' });
    expect(invokeTile).not.toHaveBeenCalled();
  });

  it('without an action a tap does nothing, and the tile is not dimmed', async () => {
    await show([st('a', { source: 'sys.cpu' })]);
    fireEvent.click(tileEl('a'));
    expect(invokeTile).not.toHaveBeenCalled();
    expect(tileEl('a').getAttribute('data-flash')).toBe('idle');
    expect(tileEl('a').getAttribute('aria-disabled')).toBeNull();
  });

  it('keeps the long-press drag handle when reordering is on', async () => {
    render(<Grid page={page('main', [st('a', { source: 'clock' })])} onReorder={() => {}} />);
    expect(tileEl('a').getAttribute('aria-roledescription')).toBe('draggable');
  });
});

describe('status tile: editor', () => {
  it('withSource keeps props valid: format kept when it fits, repo only on git', () => {
    const valid = (p: Record<string, unknown>) =>
      TILE_TYPES.status.propsSchema.safeParse(p).success;
    const bar = { source: 'sys.cpu', format: 'bar' };
    expect(withSource(bar, 'sys.mem')).toEqual({ source: 'sys.mem', format: 'bar' });
    expect(withSource(bar, 'media.nowPlaying')).toEqual({
      source: 'media.nowPlaying',
      format: 'text',
    });
    const git = withSource(bar, 'git');
    expect(git).toEqual({ source: 'git', format: 'text', repo: '' });
    const back = withSource({ ...git, repo: '/home/u/p' }, 'clock');
    expect(back).toEqual({ source: 'clock', format: 'text' });
    expect(valid(back)).toBe(true);
    expect(withSource({ source: 'clock', format: 'text', repo: '/x' }, 'git').repo).toBe('/x');
  });

  it('source picker, format picker only where it applies, repo field with its error', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <StatusEditor tile={st('a', { source: 'sys.cpu', format: 'text' })} onChange={onChange} />,
    );
    expect(screen.getByRole('button', { name: 'Big number' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Bar' }));
    expect(onChange).toHaveBeenLastCalledWith({ props: { source: 'sys.cpu', format: 'bar' } });
    fireEvent.click(screen.getByRole('button', { name: 'Git repo' }));
    expect(onChange).toHaveBeenLastCalledWith({
      props: { source: 'git', format: 'text', repo: '' },
    });

    rerender(
      <StatusEditor
        tile={st('a', { source: 'git', format: 'text', repo: 'proj' })}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('button', { name: 'Git repo' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.queryByRole('button', { name: 'Bar' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('Must be an absolute folder path');
    fireEvent.change(screen.getByLabelText(/Repo folder/), { target: { value: '/home/u/proj' } });
    expect(onChange).toHaveBeenLastCalledWith({
      props: { source: 'git', format: 'text', repo: '/home/u/proj' },
    });

    rerender(
      <StatusEditor tile={st('a', { source: 'clock', format: 'text' })} onChange={onChange} />,
    );
    expect(screen.queryByLabelText(/Repo folder/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Text' })).toBeNull();
  });
});
