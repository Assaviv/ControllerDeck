// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Page, ServerMessage, Tile, TileAction } from '@controllerdeck/protocol';
import { fakeSocket, tick } from '../state/status.fixture';

// Which sound each thing on the deck plays, and what it says; the engines themselves are in
// sound.test.ts and voice.test.ts.

const played: string[] = [];
let soundOn = true;
vi.mock('./sound', () => ({
  ...Object.fromEntries(
    ['press', 'shutter', 'error', 'claudeDone', 'claudeNeedsInput', 'pageTurn'].map((n) => [
      n,
      () => void played.push(n),
    ]),
  ),
  isOn: () => soundOn,
}));
const say = vi.fn();
vi.mock('./voice', () => ({ say }));
const said = () => say.mock.calls.map((c) => c[1] as string);
const invokeTile = vi.fn();
const invoke = vi.fn();
const listeners = new Set<(m: ServerMessage) => void>();
vi.mock('../net/socket', () => ({
  socket: {
    invokeTile,
    invoke,
    send: () => true,
    onMessage: (fn: (m: ServerMessage) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  },
}));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initStatusSync } = await import('../state/status');
const { Grid } = await import('../ui/Grid');
const { PageDeck } = await import('../ui/PageDeck');

const fake = fakeSocket();
initStatusSync(fake.socket);
fake.helloOk();

const tile = (type: string, extra: Partial<Tile> = {}): Tile => ({
  id: 't',
  type,
  label: 'Tile',
  pos: { x: 0, y: 0, w: 2, h: 2 },
  props: {},
  ...extra,
});
const page = (id: string, tiles: Tile[] = []): Page => ({
  id,
  name: id,
  grid: { cols: 3, rows: 3 },
  tiles,
});
const show = (t: Tile, onNavigate?: () => boolean) =>
  render(
    <Grid
      page={page('main', [t])}
      onNavigate={onNavigate}
      enabled={new Set(['button', 'status', 'slider', 'keyboard'])}
    />,
  );
const tapTile = () => act(async () => void fireEvent.click(screen.getAllByRole('button')[0]!));
const SHOT: TileAction = { connector: 'system.screenshot', params: {} };

afterEach(async () => {
  cleanup();
  await act(tick);
  played.length = 0;
  soundOn = true;
  say.mockReset();
  invokeTile.mockReset();
  invoke.mockReset();
});

describe('sounds: actions', () => {
  it('clicks at once, before the PC answers; success adds nothing', async () => {
    let answer!: (r: unknown) => void;
    invokeTile.mockReturnValue(new Promise((r) => (answer = r)));
    show(tile('button', { action: { connector: 'web.open', params: {} } }));
    await tapTile();
    expect(played).toEqual(['press']);
    await act(async () => answer({ ok: true }));
    expect(played).toEqual(['press']);
  });

  it.each(['button', 'status'])('screenshot on a %s tile: click, then shutter', async (type) => {
    invokeTile.mockResolvedValue({ ok: true });
    show(tile(type, { action: SHOT, props: type === 'status' ? { source: 'clock' } : {} }));
    await tapTile();
    expect(played).toEqual(['press', 'shutter']);
  });

  it('a failure plays the error tone, a cancelled prompt does not', async () => {
    invokeTile.mockResolvedValueOnce({ ok: false, error: 'boom' });
    invokeTile.mockRejectedValueOnce(new Error('timeout'));
    invokeTile.mockResolvedValueOnce({ ok: false, error: 'cancelled' });
    show(tile('button', { action: SHOT }));
    await tapTile();
    await tapTile();
    await tapTile();
    expect(played).toEqual(['press', 'error', 'press', 'error', 'press']);
  });

  it('a tile without an action is silent; a dead page button fails', async () => {
    show(tile('status', { props: { source: 'clock' } }));
    await tapTile();
    expect(played).toEqual([]);
    cleanup();
    show(tile('button', { action: { connector: 'flow.page', params: {} } }), () => false);
    await tapTile();
    expect(played).toEqual(['press', 'error']);
  });

  it('keyboard tile: quick keys and Send click, and fail with the error tone', async () => {
    show(tile('keyboard'));
    invoke.mockResolvedValueOnce({ ok: true });
    await act(async () => void fireEvent.click(screen.getByLabelText('Escape')));
    expect(played).toEqual(['press']);
    invoke.mockResolvedValueOnce({ ok: false, error: 'no' });
    fireEvent.change(screen.getByLabelText('Text to type on the PC'), { target: { value: 'hi' } });
    await act(async () => void fireEvent.submit(document.querySelector('form')!));
    expect(played).toEqual(['press', 'press', 'error']);
  });

  it('a refused slider value plays the error tone', () => {
    show(tile('slider'));
    act(() => listeners.forEach((fn) => fn({ type: 'slider.error', tileId: 't', error: 'no' })));
    expect(played).toEqual(['error']);
  });
});

describe('announcements: actions', () => {
  it('a screenshot is said after its shutter, or at once without sounds', async () => {
    invokeTile.mockResolvedValue({ ok: true });
    show(tile('button', { action: SHOT }));
    await tapTile();
    soundOn = false;
    await tapTile();
    expect(say.mock.calls).toEqual([
      ['tile:t', 'Screenshot saved.', 400],
      ['tile:t', 'Screenshot saved.', 0],
    ]);
  });

  it('a failure says the label only; success and a cancelled prompt say nothing', async () => {
    const action = { connector: 'web.open', params: {} };
    invokeTile.mockResolvedValueOnce({ ok: true });
    invokeTile.mockResolvedValueOnce({ ok: false, error: 'cancelled' });
    invokeTile.mockResolvedValueOnce({ ok: false, error: 'no such file /secret' });
    show(tile('button', { label: 'Deploy', action }));
    await tapTile();
    await tapTile();
    expect(said()).toEqual([]);
    await tapTile();
    expect(said()).toEqual(['Deploy failed.']);
    cleanup();
    invokeTile.mockRejectedValueOnce(new Error('timeout'));
    show(tile('button', { label: undefined, action }));
    await tapTile();
    expect(said()).toEqual(['Deploy failed.', 'Action failed.']);
  });

  it('keyboard and slider errors are not said', async () => {
    show(tile('keyboard'));
    invoke.mockResolvedValueOnce({ ok: false, error: 'no' });
    await act(async () => void fireEvent.click(screen.getByLabelText('Escape')));
    cleanup();
    show(tile('slider'));
    act(() => listeners.forEach((fn) => fn({ type: 'slider.error', tileId: 't', error: 'no' })));
    expect(played).toContain('error');
    expect(say).not.toHaveBeenCalled();
  });
});

describe('announcements: Claude', () => {
  const PERMISSION = { kind: 'permission', tool: 'Bash', summary: 'rm -rf secret' };
  const QUESTION = {
    kind: 'question',
    questions: [{ question: 'secret?', multiSelect: false, options: [] }],
  };
  const claude = (state: string, extra: object = {}) =>
    act(() =>
      fake.patch('claude', {
        sessions: [{ sessionId: 's', project: 'Deck', state, message: 'secret', at: 1, ...extra }],
      }),
    );

  it('says the event and the project, never the message or details; Esc says nothing', async () => {
    show(tile('status', { props: { source: 'claude' } }));
    await act(tick);
    claude('working');
    claude('done');
    claude('working');
    claude('needs-input', { detail: PERMISSION });
    claude('working');
    claude('needs-input', { detail: QUESTION });
    claude('working');
    claude('needs-input');
    claude('idle');
    claude('error');
    claude('background');
    claude('done', { project: '' });
    expect(said()).toEqual([
      'Claude is done in Deck.',
      'Claude needs your permission in Deck.',
      'Claude has a question in Deck.',
      'Claude needs your input in Deck.',
      'Claude is done.',
    ]);
    expect(say.mock.calls.every((c) => c[0] === 'claude:s')).toBe(true);
  });

  it('is not repeated after a reload or a reconnect', async () => {
    show(tile('status', { props: { source: 'claude' } }));
    await act(tick);
    claude('done');
    await act(async () => {
      fake.drop();
      fake.reopen();
      fake.helloOk();
      await tick();
    });
    claude('done');
    expect(say).not.toHaveBeenCalled();
  });
});

describe('sounds: Claude and pages', () => {
  const claude = (state: string) =>
    act(() =>
      fake.patch('claude', {
        sessions: [{ sessionId: 's', project: 'p', state, message: '', at: 1 }],
      }),
    );

  it('Claude sounds on a change only, not for the first value or after a reconnect', async () => {
    show(tile('status', { props: { source: 'claude' } }));
    await act(tick);
    claude('done');
    expect(played).toEqual([]);
    claude('working');
    claude('needs-input');
    claude('background');
    claude('done');
    claude('done');
    expect(played).toEqual(['claudeNeedsInput', 'claudeDone']);
    await act(async () => {
      fake.drop();
      fake.reopen();
      fake.helloOk();
      await tick();
    });
    claude('done');
    expect(played).toHaveLength(2);
  });

  it('ticks when another page is shown, not on load or when pages are added before it', () => {
    const deck = (ids: string[], index: number) => (
      <PageDeck
        pages={ids.map((id) => page(id))}
        index={index}
        onIndex={() => {}}
        render={() => null}
      />
    );
    const { rerender } = render(deck(['a', 'b'], 1));
    rerender(deck(['new', 'a', 'b'], 2));
    expect(played).toEqual([]);
    rerender(deck(['new', 'a', 'b'], 1));
    expect(played).toEqual(['pageTurn']);
  });
});
