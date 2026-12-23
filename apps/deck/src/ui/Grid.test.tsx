// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Config, Page, ServerMessage, Tile } from '@controllerdeck/protocol';

const invokeTile = vi.fn().mockResolvedValue({ ok: true });
vi.mock('../net/socket', () => ({ socket: { invokeTile } }));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initConfigSync } = await import('../state/config');
const { initCatalogSync } = await import('../state/catalog');
const { Grid, statusSpot } = await import('./Grid');
const { OutputSheet } = await import('./OutputSheet');

const config: Config = {
  version: 1,
  rev: 1,
  activeProfileId: 'p',
  profiles: [
    {
      id: 'p',
      name: 'P',
      pages: [
        {
          id: 'main',
          name: 'Main',
          grid: { cols: 2, rows: 2 },
          tiles: [
            {
              id: 't',
              type: 'button',
              pos: { x: 0, y: 0, w: 1, h: 1 },
              label: 'Go',
              props: {},
              action: { connector: 'web.open', params: {} },
            },
          ],
        },
      ],
    },
  ],
  contextRules: [],
  settings: {},
};

let deliver: (m: ServerMessage) => void = () => {};
const store = initConfigSync({
  send: () => true,
  onMessage: (fn) => {
    deliver = fn;
    return () => {};
  },
  onState: () => () => {},
});
initCatalogSync({ send: () => true, onMessage: () => () => {} });

afterEach(cleanup);

describe('Grid while editing', () => {
  it('does not invoke while a draft is open, and invokes again after discard', async () => {
    act(() => deliver({ type: 'config', config }));
    store.getState().edit();
    render(<Grid page={config.profiles[0]!.pages[0]!} />);
    fireEvent.click(screen.getByRole('button', { name: /Go/ }));
    expect(invokeTile).not.toHaveBeenCalled();

    store.getState().discard();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Go/ }));
    });
    expect(invokeTile).toHaveBeenCalledWith('t', 5000);
  });
});

describe('result output', () => {
  it('shows result.output in a sheet with a "Copy on phone" button', async () => {
    store.getState().discard();
    invokeTile.mockResolvedValueOnce({
      type: 'result',
      reqId: 'x',
      ok: true,
      output: 'hello\nworld',
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <>
        <Grid page={config.profiles[0]!.pages[0]!} />
        <OutputSheet />
      </>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Go/ }));
    });
    const dialog = screen.getByRole('dialog', { name: 'Go' });
    expect(dialog.querySelector('pre')?.textContent).toBe('hello\nworld');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy on phone' }));
    });
    expect(writeText).toHaveBeenCalledWith('hello\nworld');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Grid colours', () => {
  it('keeps the tile colour while flashing success and failure', async () => {
    act(() => store.getState().discard());
    act(() => deliver({ type: 'config.updated', config: { ...config, rev: 99 } }));
    render(<Grid page={config.profiles[0]!.pages[0]!} />);
    const btn = screen.getByRole('button', { name: 'Go' });
    const bg = btn.style.backgroundImage;
    expect(btn.getAttribute('data-color')).toBe('#3b82f6'); // web.open → blue
    expect(bg).toMatch(/linear-gradient/);

    invokeTile.mockResolvedValueOnce({ type: 'result', reqId: 'r', ok: true });
    await act(async () => fireEvent.click(btn));
    expect(btn.getAttribute('data-flash')).toBe('ok');
    expect(btn.className).toMatch(/deck-flash-ok/);
    expect(btn.style.backgroundImage).toBe(bg);

    invokeTile.mockResolvedValueOnce({ type: 'result', reqId: 'r', ok: false, error: 'x' });
    await act(async () => fireEvent.click(btn));
    expect(btn.getAttribute('data-flash')).toBe('err');
    expect(btn.style.backgroundImage).toBe(bg);
  });
});

describe('Grid status cell', () => {
  it('adds the status cell after the tiles and keeps it usable while disabled', () => {
    const onOpen = vi.fn();
    const page = config.profiles[0]!.pages[0]!;
    render(
      <Grid
        page={page}
        disabled
        status={(style) => (
          <button data-testid="status" style={style} onClick={onOpen}>
            S
          </button>
        )}
      />,
    );
    const status = screen.getByTestId('status');
    expect(screen.getByText('Go').closest('button')?.disabled).toBe(true);
    fireEvent.click(status);
    expect(onOpen).toHaveBeenCalledOnce();
    // The page's own 2×2 grid: "Go" stays at (0,0); the status cell takes the free row below.
    expect(screen.getByText('Go').closest('button')?.style.gridColumn).toBe('1 / span 1');
    expect(status.style.gridColumn).toBe('1 / span 2');
    expect(status.style.gridRow).toBe('2 / span 1');
    cleanup();
  });
});

describe('Grid exact layout', () => {
  const tile = (id: string, x: number, y: number, w = 1, h = 1): Tile => ({
    id,
    type: 'button',
    pos: { x, y, w, h },
    label: id,
    props: {},
  });
  const page = (cols: number, rows: number, tiles: Tile[]): Page => ({
    id: 'pg',
    name: 'Pg',
    grid: { cols, rows },
    tiles,
  });

  it('shows the page grid and every tile at its editor position', () => {
    const { container } = render(
      <Grid page={page(4, 4, [tile('a', 3, 0), tile('b', 1, 2, 2, 2)])} />,
    );
    const grid = container.querySelector('.grid') as HTMLElement;
    expect(grid.style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))');
    expect(grid.style.gridTemplateRows).toBe('repeat(4, minmax(0, 1fr))');
    const a = screen.getByText('a').closest('button')!;
    expect([a.style.gridColumn, a.style.gridRow]).toEqual(['4 / span 1', '1 / span 1']);
    const b = screen.getByText('b').closest('button')!;
    expect([b.style.gridColumn, b.style.gridRow]).toEqual(['2 / span 2', '3 / span 2']);
  });

  it('puts the status cell in a strip below a full grid', () => {
    const { container } = render(
      <Grid
        page={page(2, 1, [tile('a', 0, 0), tile('b', 1, 0)])}
        status={(style) => <div data-testid="status" style={style} />}
      />,
    );
    const grid = container.querySelector('.grid') as HTMLElement;
    expect(grid.style.gridTemplateRows).toBe('repeat(1, minmax(0, 1fr)) 48px');
    expect(screen.getByTestId('status').style.gridRow).toBe('2');
  });

  it('statusSpot: first free 2×1, else first free cell, else none', () => {
    expect(statusSpot(page(3, 2, [tile('a', 0, 0), tile('b', 2, 1)]))).toEqual({
      x: 1,
      y: 0,
      w: 2,
      h: 1,
    });
    expect(statusSpot(page(2, 2, [tile('a', 0, 0), tile('b', 1, 1)]))).toEqual({
      x: 1,
      y: 0,
      w: 1,
      h: 1,
    });
    expect(statusSpot(page(1, 1, [tile('a', 0, 0)]))).toBeNull();
  });
});

describe('flow.page buttons', () => {
  it('switch pages on the phone and never reach the PC', async () => {
    invokeTile.mockClear();
    const onNavigate = vi.fn().mockReturnValue(true);
    const page = structuredClone(config.profiles[0]!.pages[0]!);
    page.tiles[0]!.action = { connector: 'flow.page', params: { pageId: 'more' } };
    render(<Grid page={page} onNavigate={onNavigate} />);
    await act(async () => {
      fireEvent.click(screen.getByText('Go'));
    });
    expect(onNavigate).toHaveBeenCalledWith({ pageId: 'more' });
    expect(invokeTile).not.toHaveBeenCalled();
    cleanup();
  });
});

describe('long-press drag', () => {
  it('clears the "tile dragging" flag when the grid unmounts mid-drag', async () => {
    const { isTileDragging } = await import('./Grid');
    act(() => deliver({ type: 'config', config }));
    vi.useFakeTimers();
    const page = config.profiles[0]!.pages[0]!;
    const { unmount } = render(<Grid page={page} onReorder={() => {}} />);
    fireEvent.mouseDown(screen.getByText('Go').closest('button')!, {
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    act(() => vi.advanceTimersByTime(500)); // past the 400ms long-press
    expect(isTileDragging()).toBe(true);
    // A profile / page switch replaces the grid before the finger lifts.
    unmount();
    expect(isTileDragging()).toBe(false);
    vi.useRealTimers();
  });
});
