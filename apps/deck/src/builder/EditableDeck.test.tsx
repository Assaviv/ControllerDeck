// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ClientMessage, Config, ServerMessage } from '@controllerdeck/protocol';

vi.mock('../net/socket', () => ({ socket: { invokeTile: vi.fn() } }));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initConfigSync } = await import('../state/config');
const { initCatalogSync } = await import('../state/catalog');
const { EditableDeck } = await import('./EditableDeck');
const { shownPage } = await import('../state/nav');
// No local pick: the default profile's first page.
const currentPage = (c: Parameters<typeof shownPage>[0]) =>
  shownPage(c, { profileId: null, pageByProfile: {} });

const config: Config = {
  version: 1,
  rev: 7,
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
            { id: 't', type: 'button', pos: { x: 0, y: 0, w: 1, h: 1 }, label: 'Go', props: {} },
          ],
        },
      ],
    },
  ],
  contextRules: [],
  settings: {},
};

const sent: ClientMessage[] = [];
let deliver: (m: ServerMessage) => void = () => {};
const store = initConfigSync({
  send: (m) => {
    sent.push(m);
    return true;
  },
  onMessage: (fn) => {
    deliver = fn;
    return () => {};
  },
  onState: () => () => {},
});

initCatalogSync({ send: () => true, onMessage: () => () => {} });

afterEach(cleanup);

describe('EditableDeck', () => {
  it('holding empty space opens edit mode; holding a tile that is no button does not', () => {
    act(() => deliver({ type: 'config', config }));
    vi.useFakeTimers();
    try {
      render(
        <EditableDeck canEdit>
          <div data-tile="s">
            <div role="slider" />
          </div>
          <p>empty</p>
        </EditableDeck>,
      );
      fireEvent.pointerDown(screen.getByRole('slider'));
      act(() => vi.advanceTimersByTime(1000));
      expect(store.getState().draft).toBeNull();
      fireEvent.pointerDown(screen.getByText('empty'));
      act(() => vi.advanceTimersByTime(1000));
      expect(store.getState().draft).not.toBeNull();
    } finally {
      vi.useRealTimers();
      act(() => store.getState().discard());
    }
  });

  it('adds a tile with "+", deletes one from the inspector, page settings refuse a cut-off, saves', () => {
    act(() => deliver({ type: 'config', config }));
    act(() => store.getState().edit());
    render(<EditableDeck canEdit>play</EditableDeck>);

    // 3 empty cells in a 2×2 grid with one tile.
    expect(screen.getAllByRole('button', { name: /Add tile at/ })).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Add tile at column 2, row 1' }));
    fireEvent.click(screen.getByRole('button', { name: /Button/ }));
    const tiles = currentPage(store.getState().draft)!.tiles;
    expect(tiles).toHaveLength(2);
    expect(tiles[1]).toMatchObject({ type: 'button', pos: { x: 1, y: 0, w: 1, h: 1 } });
    expect(tiles[1]!.id).toMatch(/^[A-Za-z0-9_-]{10,}$/);

    // Tap the original tile → inspector → Delete.
    fireEvent.click(screen.getByLabelText('Tile Go'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(currentPage(store.getState().draft)!.tiles.map((t) => t.id)).toEqual([tiles[1]!.id]);

    // Growing the page is always allowed.
    fireEvent.click(screen.getByRole('button', { name: /^Pages$/ }));
    fireEvent.click(screen.getByRole('button', { name: /This page: name & size/ }));
    fireEvent.click(screen.getByRole('button', { name: 'More columns' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(currentPage(store.getState().draft)!.grid).toEqual({ cols: 3, rows: 2 });

    act(() => {
      store.getState().save();
    });
    const put = sent.find((m) => m.type === 'config.put');
    expect(put).toMatchObject({ type: 'config.put', expectedRev: 7 });
  });

  it('page settings list the tiles that block shrinking', () => {
    const wide: Config = structuredClone(config);
    wide.rev = 8;
    wide.profiles[0]!.pages[0]!.grid = { cols: 3, rows: 2 };
    wide.profiles[0]!.pages[0]!.tiles[0]!.pos.x = 2;
    act(() => store.getState().discard());
    act(() => deliver({ type: 'config.updated', config: wide }));
    act(() => store.getState().edit());
    render(<EditableDeck canEdit>play</EditableDeck>);
    fireEvent.click(screen.getByRole('button', { name: /^Pages$/ }));
    fireEvent.click(screen.getByRole('button', { name: /This page: name & size/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Fewer columns' }));
    expect(screen.getByRole('alert').textContent).toMatch(/Go \(column 3, row 1\)/);
    expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('opens the Rules sheet on request and focuses the requested rule', () => {
    act(() => store.getState().discard());
    act(() => store.getState().edit());
    const draft = store.getState().draft!;
    act(() =>
      store.getState().setDraft({
        ...draft,
        contextRules: [{ match: { wmClass: 'Code' }, pageId: 'main' }],
      }),
    );
    const opened = vi.fn();
    render(
      <EditableDeck canEdit openRules={{ focusRule: 0 }} onRulesOpened={opened}>
        play
      </EditableDeck>,
    );
    expect(screen.getByRole('dialog', { name: 'Auto-switch rules' })).toBeTruthy();
    expect(opened).toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByLabelText('Show page'));
    act(() => store.getState().discard());
  });

  it('PC layout: the page list switches pages and the grid sits in a phone-shaped frame', () => {
    const two: Config = structuredClone(config);
    two.rev = 9;
    two.profiles[0]!.pages.push({
      id: 'second',
      name: 'Second',
      grid: { cols: 3, rows: 5 },
      tiles: [],
    });
    act(() => store.getState().discard());
    act(() => deliver({ type: 'config.updated', config: two }));
    act(() => store.getState().edit());
    render(<EditableDeck canEdit>play</EditableDeck>);
    // Shown only at ≥1024px (Tailwind `lg:`); below that it is display:none.
    const rail = screen.getByRole('navigation', { name: 'Pages' });
    expect(rail.className).toMatch(/(^| )hidden( |$)/);
    expect(rail.className).toMatch(/lg:flex/);
    const frame = screen.getByTestId('grid-frame');
    expect(frame.className).toMatch(/lg:aspect-\[9\/19\.5\]/);
    expect(rail.querySelector('[aria-current="page"]')?.textContent).toMatch(/Main/);
    fireEvent.click(screen.getByRole('button', { name: /Second/ }));
    expect(rail.querySelector('[aria-current="page"]')?.textContent).toMatch(/Second.*3×5/);
    // The editor shows that page with its own cols×rows: 15 empty cells.
    expect(screen.getAllByRole('button', { name: /Add tile at/ })).toHaveLength(15);
    act(() => store.getState().discard());
  });
});
