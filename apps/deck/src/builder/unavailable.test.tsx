// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  tileTypeInfos,
  type CatalogEntry,
  type Config,
  type ServerMessage,
  type Tile,
  type TileAction,
} from '@controllerdeck/protocol';
import fixture from './fixtures/catalog.json';

// Actions the PC can't run now (07/01): dimmed on the deck, explained in the editor.

const invokeTile = vi.fn();
const invoke = vi.fn();
vi.mock('../net/socket', () => ({ socket: { invoke, invokeTile } }));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initConfigSync } = await import('../state/config');
const { initCatalogSync } = await import('../state/catalog');
const { EditableDeck } = await import('./EditableDeck');
const { Grid } = await import('../ui/Grid');
const { Notice } = await import('../ui/Notice');

const listeners = new Set<(m: ServerMessage) => void>();
const deliver = (m: ServerMessage) => act(() => listeners.forEach((fn) => fn(m)));
const link = {
  send: () => true,
  onMessage: (fn: (m: ServerMessage) => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  onState: () => () => {},
};
const store = initConfigSync(link);
initCatalogSync(link);

const REASON = 'GNOME extension not active';
/** The PC's catalog, with or without the window actions. */
const catalog = (windows: boolean) =>
  deliver({
    type: 'catalog',
    connectors: (fixture as CatalogEntry[]).map((e) =>
      !windows && e.category === 'Windows' ? { ...e, unavailable: REASON } : e,
    ),
    tileTypes: tileTypeInfos(),
  });

const WINDOW: TileAction = { connector: 'window.action', params: { action: 'close' } };
const LOCK: TileAction = { connector: 'system.lock', params: {} };
const seq = (stopOnError: boolean): TileAction => ({
  connector: 'flow.sequence',
  params: { stopOnError, steps: [LOCK, WINDOW] },
});
const button = (id: string, x: number, action?: TileAction): Tile => ({
  id,
  type: 'button',
  pos: { x, y: 0, w: 1, h: 1 },
  label: id,
  props: {},
  action,
});
const TILES = [
  button('window', 0, WINDOW),
  button('lock', 1, LOCK),
  button('seq', 2, seq(true)),
  button('seq-on', 3, seq(false)),
  button('empty', 4),
];
const config: Config = {
  version: 1,
  rev: 1,
  activeProfileId: 'p',
  profiles: [
    {
      id: 'p',
      name: 'P',
      pages: [{ id: 'main', name: 'Main', grid: { cols: 5, rows: 2 }, tiles: TILES }],
    },
  ],
  contextRules: [],
  settings: {},
};

beforeEach(() => {
  invokeTile.mockReset();
  invoke.mockReset();
});
afterEach(() => {
  cleanup();
  act(() => store.getState().discard());
});

describe('on the deck', () => {
  const show = () =>
    render(
      <>
        <Grid page={config.profiles[0]!.pages[0]!} />
        <Notice />
      </>,
    );
  const dimmed = () =>
    screen
      .getAllByRole('button')
      .filter((b) => b.hasAttribute('data-unavailable'))
      .map((b) => b.textContent);

  it('dims what the PC can’t do, and stops when it can again', () => {
    catalog(false);
    show();
    expect(dimmed()).toEqual(['window', 'seq']);
    const b = screen.getByRole('button', { name: 'window' }) as HTMLButtonElement;
    expect([b.disabled, b.getAttribute('aria-disabled')]).toEqual([false, null]);
    expect(b.getAttribute('aria-description')).toBe(REASON);
    catalog(true);
    expect(dimmed()).toEqual([]);
    catalog(false);
    expect(dimmed()).toEqual(['window', 'seq']);
  });

  it('a press still goes to the PC, and shows the reason for a moment', async () => {
    vi.useFakeTimers();
    catalog(false);
    show();
    invokeTile.mockResolvedValue({ ok: false, error: REASON });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'window' })));
    expect(invokeTile).toHaveBeenCalledWith('window', expect.any(Number));
    expect(screen.getByTestId('notice').textContent).toBe(REASON);
    act(() => void vi.advanceTimersByTime(5000));
    expect(screen.queryByTestId('notice')).toBeNull();
    vi.useRealTimers();
  });

  it('a press that works after all, or another failure, shows none', async () => {
    catalog(false);
    show();
    invokeTile.mockResolvedValueOnce({ ok: true });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'window' })));
    invokeTile.mockResolvedValueOnce({ ok: false, error: 'failed' });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'lock' })));
    expect(screen.queryByTestId('notice')).toBeNull();
  });
});

describe('a choice that the PC does not have (07/04)', () => {
  const NO = 'Not available on Sway';
  const sway = () =>
    deliver({
      type: 'catalog',
      connectors: (fixture as CatalogEntry[]).map((e) =>
        e.id === 'window.action'
          ? { ...e, unavailableChoices: { action: { minimize: NO, close: NO } } }
          : e,
      ),
      tileTypes: tileTypeInfos(),
    });

  it('dims the tile that uses it, and no other', () => {
    sway();
    render(<Grid page={config.profiles[0]!.pages[0]!} />);
    expect(screen.getByRole('button', { name: 'window' }).getAttribute('aria-description')).toBe(
      NO,
    );
    expect(screen.getByRole('button', { name: 'lock' }).hasAttribute('data-unavailable')).toBe(
      false,
    );
  });

  it('is left out of the editor, except where it is set', () => {
    deliver({ type: 'config', config });
    sway();
    act(() => store.getState().edit());
    render(<EditableDeck canEdit>play</EditableDeck>);
    fireEvent.click(screen.getByLabelText('Tile window'));
    const dialog = within(screen.getByRole('dialog', { name: 'Edit button' }));
    expect(dialog.getByTestId('unavailable').textContent).toContain(NO);
    const text = document.body.textContent;
    expect(text).toContain('Close (not available)');
    expect(text).not.toContain('Minimize');
    expect(text).toContain('Fullscreen');
  });
});

describe('in the editor', () => {
  const open = (id: string) => {
    deliver({
      type: 'config.updated',
      config: { ...config, rev: store.getState().config!.rev + 1 },
    });
    act(() => store.getState().edit());
    render(<EditableDeck canEdit>play</EditableDeck>);
    fireEvent.click(screen.getByLabelText(`Tile ${id}`));
    return within(screen.getByRole('dialog', { name: 'Edit button' }));
  };
  beforeEach(() => {
    deliver({ type: 'config', config });
    catalog(false);
  });

  it('the inspector says why, live; the tile can be changed, tested and saved', async () => {
    const dialog = open('window');
    expect(dialog.getByTestId('unavailable').textContent).toContain(REASON);
    fireEvent.change(dialog.getByPlaceholderText('Text on the button'), {
      target: { value: 'Close it' },
    });
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(screen.queryByText(/needs fixing before saving/)).toBeNull();
    invoke.mockResolvedValue({ ok: false, error: REASON });
    await act(async () => void fireEvent.click(dialog.getByRole('button', { name: /Test on/ })));
    expect(dialog.getByRole('alert').textContent).toContain(REASON);
    catalog(true);
    expect(dialog.queryByTestId('unavailable')).toBeNull();
  });

  it('a sequence names the step, also where it goes on after an error', () => {
    const stops = open('seq');
    expect(stops.getByTestId('unavailable').textContent).toContain(`step 2: ${REASON}`);
    cleanup();
    act(() => store.getState().discard());
    const goesOn = open('seq-on');
    expect(goesOn.queryByTestId('unavailable')).toBeNull();
    expect(goesOn.getByTestId('step-1').textContent).not.toContain(REASON);
    expect(goesOn.getByTestId('step-2').textContent).toContain(REASON);
  });

  it('the picker lists them last and disabled, with the reason', () => {
    const dialog = open('empty');
    fireEvent.click(dialog.getByRole('button', { name: 'Choose an action' }));
    fireEvent.change(dialog.getByLabelText('Search actions'), { target: { value: 'app' } });
    const found = within(dialog.getByTestId('action-picker')).getAllByRole(
      'button',
    ) as HTMLButtonElement[];
    const cards = found.filter((b) => b.textContent !== 'Cancel');
    const off = cards.map((b) => b.disabled);
    expect(off).toContain(true);
    expect(off).toContain(false);
    expect(off).toEqual([...off].sort((a, b) => Number(a) - Number(b)));
    for (const b of cards) expect(b.textContent!.includes(REASON)).toBe(b.disabled);
  });
});
