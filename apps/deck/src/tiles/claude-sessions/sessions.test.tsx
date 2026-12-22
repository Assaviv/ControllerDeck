// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ClaudeSession, Config, Page, ServerMessage, Tile } from '@controllerdeck/protocol';
import { fakeSocket, tick } from '../../state/status.fixture';

vi.mock('../../net/socket', () => ({ socket: {} }));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initStatusSync } = await import('../../state/status');
const { initConfigSync } = await import('../../state/config');
const { claudePopupStore } = await import('../../state/claudePopup');
const { claudeListStore } = await import('../../state/claudeList');
const { Grid, isTileDragging } = await import('../../ui/Grid');
const { PageDeck } = await import('../../ui/PageDeck');
const { ClaudePopup } = await import('../../ui/ClaudePopup');
const { ClaudeListSheet } = await import('../../ui/ClaudeListSheet');
const { SessionsPreview } = await import('./SessionsTile');

const fake = fakeSocket();
initStatusSync(fake.socket);
let deliver: (m: ServerMessage) => void = () => {};
const config = initConfigSync({
  send: () => true,
  onMessage: (fn) => ((deliver = fn), () => {}),
  onState: () => () => {},
});

const MIN = 60_000;
/** The PC's clock is an hour ahead of this phone's. */
const PHONE = new Date(2026, 11, 22, 13, 0).getTime();
const PC = PHONE + 60 * MIN;

const tile: Tile = {
  id: 't',
  type: 'claude-sessions',
  pos: { x: 0, y: 0, w: 4, h: 3 },
  props: {},
};
const page = (id: string, tiles: Tile[]): Page => ({
  id,
  name: id,
  grid: { cols: 6, rows: 3 },
  tiles,
});
const s = (id: string, extra: Partial<ClaudeSession> = {}): ClaudeSession => ({
  sessionId: id,
  state: 'working',
  project: 'Deck',
  title: id.toUpperCase(),
  message: '',
  at: PC,
  since: PC - 5 * MIN,
  startedAt: PC - 60 * MIN,
  ...extra,
});
const asks = (id: string, extra: Partial<ClaudeSession> = {}) =>
  s(id, { state: 'needs-input', message: `${id} asks`, ...extra });
const many = (n: number) =>
  Array.from({ length: n }, (_, i) => s(`s${i}`, { startedAt: PC - 60 * MIN + i }));

const patch = (...sessions: ClaudeSession[]) => act(() => fake.patch('claude', { sessions }, PC));
const root = () => document.querySelector<HTMLElement>('[data-tile="t"]')!;
const rows = () => [...root().querySelectorAll<HTMLElement>('[data-session]')];
const order = () => rows().map((r) => r.dataset.session);
const row = (id: string) => rows().find((r) => r.dataset.session === id)!;
const popup = () => claudePopupStore.getState();
/** A tap as the browser reports it: with pointer events around it, moved by `dx`, `dy`. */
function tap(el: Element, dx = 0, dy = 0) {
  const to = { clientX: 100 + dx, clientY: 100 + dy, pointerId: 1, isPrimary: true };
  fireEvent.pointerDown(el, { clientX: 100, clientY: 100, pointerId: 1, isPrimary: true });
  if (dx || dy) fireEvent.pointerMove(el, to);
  fireEvent.pointerUp(el, to);
  fireEvent.click(el, { detail: 1 });
}

/** The tile's inner size in px; happy-dom has no layout. */
let size = { w: 320, h: 240 };
beforeEach(() => {
  size = { w: 320, h: 240 };
  const inTile = (el: HTMLElement) => !!el.closest('[data-tile]');
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return inTile(this) ? size.w : 400;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return inTile(this) ? size.h : 0;
  });
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout'] });
  vi.setSystemTime(PHONE);
  fake.reopen();
  fake.helloOk();
  fake.sent.length = 0;
});
afterEach(async () => {
  act(() => {
    popup().close();
    claudeListStore.getState().close();
  });
  config.setState({ draft: null });
  cleanup();
  await act(tick);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function show(...sessions: ClaudeSession[]) {
  render(
    <>
      <Grid page={page('p', [tile])} />
      <ClaudeListSheet />
      <ClaudePopup />
    </>,
  );
  await act(tick);
  patch(...sessions);
}

describe('order', () => {
  it('A needs input, B starts working: A stays on top and stays "Needs input"', async () => {
    const a = { since: PC - 2 * MIN, startedAt: PC - 9 * MIN };
    await show(asks('a', a));
    patch(s('b', { startedAt: PC, since: PC }), asks('a', a));
    expect(order()).toEqual(['a', 'b']);
    expect(row('a').textContent).toBe('ANeeds input · Deck2 min');
    expect(root().textContent).toMatch(/^Claude sessions2/);
  });

  it('rows stay where they are while three sessions send events in turn', async () => {
    const [a, b, c] = many(3) as [ClaudeSession, ClaudeSession, ClaudeSession];
    await show(c, b, a);
    for (const sessions of [
      [a, c, b],
      [b, a, c],
      [{ ...c, state: 'done' as const, since: PC }, b, a],
    ]) {
      patch(...sessions);
      expect(order()).toEqual(['s0', 's1', 's2']);
    }
  });
});

describe('what a row says', () => {
  it('to a screen reader: title, state and time', async () => {
    await show(asks('a', { title: 'Phone controller', since: PC - 2 * MIN }));
    expect(row('a').getAttribute('aria-label')).toBe('Phone controller, needs input, 2 minutes');
  });

  it('"No news" counts from the last event', async () => {
    await show(s('a', { quiet: true, at: PC - 45 * MIN, title: 'Deck 2' }));
    expect(row('a').textContent).toBe('Deck 2No news45 min');
    expect(row('a').className).toContain('opacity-60');
  });

  it('time runs on the PC clock: every second in the first minute, then every minute', async () => {
    await show(s('a', { since: PC - 58_000, title: 'Deck' }));
    const time = () => row('a').textContent!.replace('DeckWorking', '');
    const seen = [time()];
    for (let i = 0; i < 4; i++) {
      act(() => void vi.advanceTimersByTime(1000));
      seen.push(time());
    }
    expect(seen).toEqual(['58 s', '59 s', '1 min', '1 min', '1 min']);
    act(() => void vi.advanceTimersByTime(57_000));
    expect(time()).toBe('1 min');
    act(() => void vi.advanceTimersByTime(1000));
    expect(time()).toBe('2 min');
  });

  it('no session, no connection, and an older PC without names and times', async () => {
    await show();
    expect(root().textContent).toBe('Claude sessionsNo Claude session');
    patch({ sessionId: 'x', state: 'done', project: 'Deck', message: '', at: PC - 3 * MIN });
    expect(row('x').textContent).toBe('DeckDone3 min');
    act(() => fake.drop());
    expect(root().textContent).toBe('Claude sessions—');
  });
});

describe('size', () => {
  const setSize = async (w: number, h: number, ...sessions: ClaudeSession[]) => {
    cleanup();
    size = { w, h };
    await show(...sessions);
  };

  it('only whole rows; the rest is a line of its own, with who waits in it', async () => {
    for (const h of [140, 180, 220, 300, 350]) {
      await setSize(300, h, ...many(8));
      const lines = rows().length + 1;
      // Padding, header, and 44 px with a gap for each line.
      expect(16 + 24 + lines * 48 - 4).toBeLessThanOrEqual(h);
      expect(16 + 24 + (lines + 1) * 48 - 4).toBeGreaterThan(h);
      expect(root().textContent).toContain(`+${8 - rows().length} more`);
    }
    await setSize(300, 140, asks('a'), asks('b'), asks('c'), s('d'));
    expect(rows()).toHaveLength(1);
    expect(root().textContent).toMatch(/\+3 more · 2 need input$/);
    await setSize(300, 180, ...many(3));
    expect(rows()).toHaveLength(3);
    expect(root().textContent).not.toContain('more');
  });

  it('too low or too narrow for rows: only the numbers', async () => {
    for (const [w, h, text] of [
      [250, 104, '1 waiting ·2 working'],
      [104, 250, '1 waiting2 working'],
    ] as const) {
      await setSize(w, h, asks('a'), s('b'), s('c'));
      expect(rows()).toHaveLength(0);
      expect(root().textContent).toBe(`Claude sessions3${text}`);
    }
  });
});

describe('taps', () => {
  it('a row opens the sheet for that session, with its title', async () => {
    await show(s('b', { title: 'Fix login bug' }), asks('a'));
    tap(row('b'));
    expect(popup()).toMatchObject({ isOpen: true, sessionId: 'b', forQuestion: false });
    expect(screen.getByRole('dialog', { name: 'Claude · Fix login bug' }).textContent).toContain(
      'Deck',
    );
    act(() => popup().close());
    tap(row('a'));
    expect(popup()).toMatchObject({ sessionId: 'a', forQuestion: true });
    expect(screen.getByTestId('claude-popup').textContent).toContain('a asks');
  });

  it('"+N more" and the numbers open the full list, and a row there its session', async () => {
    size = { w: 300, h: 140 };
    await show(...many(8));
    tap(screen.getByRole('button', { name: '+7 more' }));
    await act(tick);
    const list = () => screen.queryByTestId('claude-list');
    const all = [...list()!.querySelectorAll('button')];
    expect(all).toHaveLength(8);
    fireEvent.click(all[7]!);
    expect(list()).toBeNull();
    expect(popup().sessionId).toBe('s7');
  });

  it('the numbers of one session open that session', async () => {
    size = { w: 250, h: 104 };
    await show(s('a'));
    tap(screen.getByRole('button', { name: '1 working' }));
    expect(popup().sessionId).toBe('a');
  });

  it('a press that moved does not count, in any direction; the keyboard always does', async () => {
    await show(s('a'));
    tap(row('a'), 30);
    tap(row('a'), 0, -30);
    expect(popup().isOpen).toBe(false);
    fireEvent.click(row('a'), { detail: 0 });
    expect(popup().isOpen).toBe(true);
    act(() => popup().close());
    tap(row('a'), 3, 3);
    expect(popup().isOpen).toBe(true);
  });

  it('nothing opens while the layout is edited', async () => {
    await show(s('a'));
    config.setState({ draft: {} as Config });
    tap(row('a'));
    expect(popup().isOpen).toBe(false);
  });
});

describe('gestures that start on a row', () => {
  it('a swipe turns the page and opens nothing', async () => {
    const onIndex = vi.fn();
    render(
      <PageDeck
        pages={[page('one', [tile]), page('two', [])]}
        index={0}
        onIndex={onIndex}
        render={(p) => <Grid page={p} />}
      />,
    );
    await act(tick);
    patch(s('a'));
    tap(row('a'), -200);
    expect(onIndex).toHaveBeenCalledWith(1);
    expect(popup().isOpen).toBe(false);
  });

  it('a long press picks the tile up', async () => {
    act(() => deliver({ type: 'config', config: {} } as unknown as ServerMessage));
    render(<Grid page={page('p', [tile])} onReorder={() => {}} />);
    await act(tick);
    patch(s('a'));
    fireEvent.mouseDown(row('a'), { button: 0, clientX: 10, clientY: 10 });
    act(() => void vi.advanceTimersByTime(500));
    expect(isTileDragging()).toBe(true);
    fireEvent.mouseUp(row('a'));
    act(() => void vi.advanceTimersByTime(500));
    expect(isTileDragging()).toBe(false);
  });
});

it('asks the PC only while its page is on screen; the preview never does', async () => {
  const pages = [page('one', []), page('two', [tile])];
  const deck = (index: number) => (
    <PageDeck pages={pages} index={index} onIndex={() => {}} render={(p) => <Grid page={p} />} />
  );
  const { rerender } = render(deck(0));
  render(<SessionsPreview tile={tile} />);
  await act(tick);
  expect(fake.sent).toEqual([]);
  expect(screen.getByText('Phone controller').closest('button')).toBeNull();
  rerender(deck(1));
  await act(tick);
  expect(fake.sent).toEqual([{ type: 'state.subscribe', keys: ['claude'] }]);
});
