// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  Config as ConfigSchema,
  allTiles,
  folderPage,
  type ClientMessage,
  type Config,
  type Page,
  type ServerMessage,
  type Tile,
} from '@controllerdeck/protocol';

const invokeTile = vi.fn(async (_id: string) => ({ ok: true }));
vi.mock('../../net/socket', () => ({ socket: { invokeTile } }));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initConfigSync, useConfig } = await import('../../state/config');
const { initCatalogSync } = await import('../../state/catalog');
const { followEditSessions, navStore, openFolders, shownPage, useNav } =
  await import('../../state/nav');
const { useFolderHistory } = await import('../../state/folderHistory');
const { DeckPage } = await import('../../ui/DeckPage');
const { EditableDeck } = await import('../../builder/EditableDeck');

const btn = (id: string, x: number, extra: Partial<Tile> = {}): Tile => ({
  id,
  type: 'button',
  pos: { x, y: 0, w: 1, h: 1 },
  label: id,
  props: {},
  action: { connector: 'web.open', params: {} },
  ...extra,
});
const page = (id: string, tiles: Tile[]): Page => ({
  id,
  name: id,
  grid: { cols: 3, rows: 2 },
  tiles,
});
const folder = (id: string, x: number, tiles: Tile[]): Tile =>
  btn(id, x, { type: 'folder', props: { page: page(`${id}-page`, tiles) }, action: undefined });

let rev = 0;
const config = (tiles: Tile[]): Config => ({
  version: 1,
  rev: ++rev,
  activeProfileId: 'p',
  profiles: [{ id: 'p', name: 'P', pages: [page('home', tiles), page('other', [])] }],
  contextRules: [],
  settings: {},
});
const TILES = [
  btn('top', 0),
  folder('work', 1, [btn('one', 0), folder('deep', 1, [btn('two', 0)]), btn('last', 2)]),
];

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
followEditSessions(store, navStore);
initCatalogSync({ send: () => true, onMessage: () => () => {} });
const show = (tiles: Tile[]) =>
  act(() => deliver({ type: 'config.updated', config: config(tiles) }));

/** What App does with the page on screen. */
function Deck(props: { disabled?: boolean; onNavigate?: () => boolean }) {
  const config = useConfig((s) => s.config);
  const shown = useConfig((s) => s.draft ?? s.config);
  const nav = useNav((s) => s);
  useFolderHistory(openFolders(shownPage(shown, nav), nav.folders).length);
  return (
    <EditableDeck canEdit>
      <DeckPage page={shownPage(config, nav)!} {...props} status={() => <i>status</i>} />
    </EditableDeck>
  );
}

const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const here = () => document.querySelector('[aria-current="location"]')?.textContent;
/** Android's Back: the browser has moved to the entry `state` belongs to. */
const back = (state: unknown) =>
  act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state })));

beforeEach(() => {
  history.replaceState(null, '');
  navStore.setState({ profileId: null, pageByProfile: {}, folders: [] });
  show(TILES);
});
afterEach(() => {
  cleanup();
  act(() => store.getState().discard());
  vi.restoreAllMocks();
  invokeTile.mockClear();
});

describe('a folder on the deck', () => {
  it('previews its first four tiles in reading order', () => {
    const icons = [3, 1, 0, 2, 4].map((i) =>
      btn(`t${i}`, i % 3, { label: `${i}`, pos: { x: i % 3, y: i < 3 ? 0 : 1, w: 1, h: 1 } }),
    );
    show([folder('work', 0, icons)]);
    render(<Deck />);
    expect(screen.getAllByTestId('folder-chip').map((c) => c.textContent)).toEqual([
      '0',
      '1',
      '2',
      '3',
    ]);
  });

  it('opens, its tiles run by their own id at their saved cell, and back returns', async () => {
    render(<Deck />);
    tap('work');
    expect(screen.queryByRole('button', { name: 'top' })).toBeNull();
    expect(screen.getByText('status')).toBeTruthy();
    const one = screen.getByRole('button', { name: 'one' });
    // Column 1, row 1: the back control takes no cell.
    expect([one.style.gridColumn, one.style.gridRow]).toEqual(['1 / span 1', '1 / span 1']);
    await act(async () => fireEvent.click(one));
    expect(invokeTile).toHaveBeenCalledWith('one', expect.any(Number));
    tap('deep');
    expect(here()).toBe('deep');
    expect(screen.getByRole('button', { name: 'two' })).toBeTruthy();
    tap('Back');
    expect(here()).toBe('work');
    tap('Back');
    expect(screen.getByRole('button', { name: 'top' })).toBeTruthy();
  });

  it('opens while the PC is away', () => {
    render(<Deck disabled />);
    tap('work');
    expect((screen.getByRole('button', { name: 'one' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('closes when the page changes, however that happens', () => {
    render(<Deck />);
    tap('work');
    act(() => navStore.getState().setPage('p', 'other'));
    expect(here()).toBeUndefined();
    act(() => navStore.getState().setPage('p', 'home'));
    expect(screen.getByRole('button', { name: 'top' })).toBeTruthy();
  });

  it('follows a change on the PC, and falls back to what is left when it is deleted', () => {
    render(<Deck />);
    tap('work');
    tap('deep');
    show([btn('top', 0), folder('work', 1, [btn('fresh', 0)])]);
    expect(here()).toBe('work');
    expect(screen.getByRole('button', { name: 'fresh' })).toBeTruthy();
    show([btn('top', 0)]);
    expect(here()).toBeUndefined();
    expect(screen.getByRole('button', { name: 'top' })).toBeTruthy();
  });
});

describe('Android Back', () => {
  it('closes one folder per press', () => {
    const push = vi.spyOn(history, 'pushState');
    render(<Deck />);
    expect(push).not.toHaveBeenCalled();
    tap('work');
    tap('deep');
    expect(push.mock.calls.map((c) => c[0])).toEqual([{ folder: 1 }, { folder: 2 }]);
    back({ folder: 1 });
    expect(here()).toBe('work');
    back(null);
    expect(screen.getByRole('button', { name: 'top' })).toBeTruthy();
  });

  it('a folder closed another way takes its history entries with it', () => {
    vi.spyOn(history, 'pushState').mockImplementation(() => {});
    const go = vi.spyOn(history, 'go').mockImplementation(() => {});
    render(<Deck />);
    tap('work');
    tap('deep');
    act(() => navStore.getState().setPage('p', 'other'));
    expect(go).toHaveBeenCalledExactlyOnceWith(-2);
  });

  it('a reload in a folder starts on the page, without a leftover entry', () => {
    history.replaceState({ folder: 2 }, '');
    const go = vi.spyOn(history, 'go').mockImplementation(() => {});
    render(<Deck />);
    expect(screen.getByRole('button', { name: 'top' })).toBeTruthy();
    expect(go).toHaveBeenCalledExactlyOnceWith(-2);
  });
});

describe('editing folders', () => {
  const draftTiles = () => [...allTiles(store.getState().draft!)].map((t) => t.id);
  const edit = () => {
    act(() => store.getState().edit());
    render(<Deck />);
  };
  const openTile = (id: string) => fireEvent.click(screen.getByLabelText(`Tile ${id}`));

  it('a tap goes inside; a tile added there is saved there', () => {
    edit();
    openTile('work');
    expect(here()).toBe('work');
    fireEvent.click(screen.getByRole('button', { name: 'Add tile at column 1, row 2' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Add tile' })).getByRole('button', {
        name: /^Button/,
      }),
    );
    sent.length = 0;
    act(() => void store.getState().save());
    const put = sent.find((m) => m.type === 'config.put')!;
    const saved = ConfigSchema.parse(put.config);
    const work = saved.profiles[0]!.pages[0]!.tiles[1]!;
    expect(folderPage(work)!.tiles).toHaveLength(4);
    expect(saved.profiles[0]!.pages[0]!.tiles).toHaveLength(2);
    act(() => deliver({ type: 'config.updated', config: { ...saved, rev: saved.rev + 1 } }));
    act(() => deliver({ type: 'config.ok', rev: saved.rev + 1 }));
    // Still in the folder that was edited.
    expect(here()).toBe('work');
  });

  it("the pencil edits the folder's own tile; deleting it says what went with it", () => {
    edit();
    openTile('work');
    tap("Edit this folder's tile");
    const inspector = screen.getByRole('dialog', { name: 'Edit button' });
    fireEvent.change(within(inspector).getByLabelText('Label'), { target: { value: 'Office' } });
    expect(store.getState().draft!.profiles[0]!.pages[0]!.tiles[1]!.label).toBe('Office');
    fireEvent.click(within(inspector).getByRole('button', { name: 'Delete' }));
    expect(draftTiles()).toEqual(['top']);
    expect(screen.getByRole('alert').textContent).toMatch(/“Office” was deleted with 4 tiles/);
    act(() => store.getState().discard());
    expect(screen.getByRole('button', { name: /work/ })).toBeTruthy();
  });

  it('two new folders get different ids, and a third level offers no folder', () => {
    edit();
    const add = (cell: string) => {
      fireEvent.click(screen.getByRole('button', { name: `Add tile at ${cell}` }));
      return screen.getByRole('dialog', { name: 'Add tile' });
    };
    for (const cell of ['column 1, row 2', 'column 2, row 2'])
      fireEvent.click(within(add(cell)).getByRole('button', { name: /^Folder/ }));
    expect(ConfigSchema.safeParse(store.getState().draft).error).toBeUndefined();

    openTile('work');
    openTile('deep');
    fireEvent.click(within(add('column 2, row 1')).getByRole('button', { name: /^Folder/ }));
    const third = draftTiles().find((id) => !['top', 'work', 'one', 'deep', 'two'].includes(id))!;
    openTile(third);
    expect(within(add('column 1, row 1')).queryByText('Folder')).toBeNull();
  });

  it('Back with a sheet open never applies it to the grid outside', () => {
    edit();
    openTile('work');
    tap('Folder size');
    expect(screen.getByRole('dialog', { name: 'Folder size' })).toBeTruthy();
    back(null);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Discard returns to the folder that was open before editing', () => {
    render(<Deck />);
    tap('work');
    act(() => store.getState().edit());
    expect(here()).toBe('work');
    openTile('deep');
    act(() => store.getState().discard());
    expect(here()).toBe('work');
  });
});

describe('page-link tile', () => {
  const link = (props: Tile['props']) =>
    btn('l', 0, { type: 'page-link', label: undefined, action: undefined, props });

  it('is named after its page and switches on the phone, also while the PC is away', () => {
    const onNavigate = vi.fn(() => true);
    show([link({ pageId: 'other' })]);
    render(<Deck disabled onNavigate={onNavigate} />);
    tap('other');
    expect(onNavigate).toHaveBeenCalledWith({ pageId: 'other' });
    expect(invokeTile).not.toHaveBeenCalled();
  });

  it('a missing target flashes an error, like a "Go to page" button', () => {
    show([link({ pageId: 'gone' })]);
    render(<Deck onNavigate={() => false} />);
    tap('Pick a page');
    expect(screen.getByRole('button', { name: 'Pick a page' }).dataset.flash).toBe('err');
  });

  it('without a target it does nothing', () => {
    const onNavigate = vi.fn(() => true);
    show([link({})]);
    render(<Deck onNavigate={onNavigate} />);
    tap('Pick a page');
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('the inspector picks a page or a profile, one at a time', () => {
    show([link({ pageId: 'other' })]);
    act(() => store.getState().edit());
    render(<Deck />);
    fireEvent.click(screen.getByLabelText('Tile l'));
    fireEvent.change(screen.getByLabelText(/Or a profile/), { target: { value: 'p' } });
    expect([...allTiles(store.getState().draft!)][0]!.props).toEqual({ profileId: 'p' });
  });
});
