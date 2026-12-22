// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Page, ServerMessage, Tile, TileAction } from '@controllerdeck/protocol';
import { fakeSocket, tick } from '../state/status.fixture';

// Which sound each thing on the deck plays; the engine itself is in sound.test.ts.

const played: string[] = [];
vi.mock('./sound', () =>
  Object.fromEntries(
    ['press', 'shutter', 'error', 'claudeDone', 'claudeNeedsInput', 'pageTurn'].map((n) => [
      n,
      () => void played.push(n),
    ]),
  ),
);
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
