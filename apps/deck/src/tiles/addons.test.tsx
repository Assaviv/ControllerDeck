// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  TILE_TYPES,
  TILE_TYPE_IDS,
  tileTypeInfos,
  type Config,
  type Page,
  type ServerMessage,
  type Tile,
} from '@controllerdeck/protocol';

const invokeTile = vi.fn();
vi.mock('../net/socket', () => ({ socket: { invokeTile } }));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initConfigSync } = await import('../state/config');
const { initCatalogSync } = await import('../state/catalog');
const { Grid } = await import('../ui/Grid');
const { EditableDeck } = await import('../builder/EditableDeck');
const { AddonsSheet, tileCounts } = await import('../ui/AddonsSheet');
const { SettingsSheet } = await import('../ui/SettingsSheet');
const { tilePropsProblem, invalidTiles } = await import('../builder/validate');
const { newTile } = await import('../builder/AddTileSheet');
const { TILE_DEFS, addableTypes, enabledTypes, inertReason, setAddonEnabled, tileDef } =
  await import('./registry');

const btn = (id: string, x: number, extra: Partial<Tile> = {}): Tile => ({
  id,
  type: 'button',
  pos: { x, y: 0, w: 1, h: 1 },
  label: id.toUpperCase(),
  props: {},
  ...extra,
});
const page = (tiles: Tile[]): Page => ({
  id: 'main',
  name: 'Main',
  grid: { cols: 3, rows: 2 },
  tiles,
});
const configWith = (tiles: Tile[], settings: Config['settings'] = {}): Config => ({
  version: 1,
  rev: 3,
  activeProfileId: 'p',
  profiles: [{ id: 'p', name: 'P', pages: [page(tiles)] }],
  contextRules: [],
  settings,
});

let deliver: (m: ServerMessage) => void = () => {};
const store = initConfigSync({
  send: () => true,
  onMessage: (fn) => {
    deliver = fn;
    return () => {};
  },
  onState: () => () => {},
});
let deliverCatalog: (m: ServerMessage) => void = () => {};
const catalog = initCatalogSync({
  send: () => true,
  onMessage: (fn) => {
    deliverCatalog = fn;
    return () => {};
  },
});

afterEach(() => {
  cleanup();
  act(() => store.getState().discard());
  invokeTile.mockReset();
});

describe('registry', () => {
  it('has a deck module for every protocol tile type, in TILE_TYPES order', () => {
    expect(TILE_DEFS.map((d) => d.type)).toEqual(TILE_TYPE_IDS);
    for (const d of TILE_DEFS) {
      expect(d.title).toBe(TILE_TYPES[d.type].title);
      expect(d.description).toBe(TILE_TYPES[d.type].description);
      // A new tile must be valid for the daemon as it comes out of "+".
      expect(TILE_TYPES[d.type].propsSchema.safeParse(d.defaultProps ?? {}).success).toBe(true);
      expect(d.minSize.w).toBeLessThanOrEqual(d.defaultSize.w);
      expect(d.minSize.h).toBeLessThanOrEqual(d.defaultSize.h);
    }
  });

  it('Button: on by default, has an action, 1×1', () => {
    expect(enabledTypes(null).has('button')).toBe(true);
    expect(tileDef('button')).toMatchObject({ hasAction: true, defaultSize: { w: 1, h: 1 } });
    expect(tileDef('hologram')).toBeUndefined();
  });

  it('setAddonEnabled writes the full list; on again restores it', () => {
    const off = setAddonEnabled(configWith([]), 'button', false);
    expect(off.settings).toEqual({
      enabledAddons: ['status', 'claude-sessions', 'slider', 'folder', 'page-link'],
    });
    expect(enabledTypes(off).has('button')).toBe(false);
    expect(setAddonEnabled(off, 'button', true).settings).toEqual({
      enabledAddons: ['button', 'status', 'claude-sessions', 'slider', 'folder', 'page-link'],
    });
  });

  it('addableTypes: only types that are on and that the PC accepts', () => {
    const on = enabledTypes(null);
    const defaults = ['button', 'status', 'claude-sessions', 'slider', 'folder', 'page-link'];
    expect(addableTypes(on, null).map((d) => d.type)).toEqual(defaults);
    expect(addableTypes(new Set(), null)).toEqual([]);
    expect(addableTypes(on, tileTypeInfos()).map((d) => d.type)).toEqual(defaults);
    // An older daemon that only knows Button.
    expect(
      addableTypes(
        on,
        tileTypeInfos().filter((t) => t.type === 'button'),
      ).map((d) => d.type),
    ).toEqual(['button']);
    expect(addableTypes(on, [])).toEqual([]); // an older daemon that doesn't list it
  });

  it('inertReason: unknown type, add-on off, or fine', () => {
    expect(inertReason('hologram', new Set(['hologram']))).toBe('unknown');
    expect(inertReason('button', new Set())).toBe('off');
    expect(inertReason('button', new Set(['button']))).toBeNull();
  });

  it('newTile uses the type default size and props', () => {
    const t = newTile(tileDef('button')!, { x: 2, y: 1 }, page([]));
    expect(t).toMatchObject({ type: 'button', pos: { x: 2, y: 1, w: 1, h: 1 }, props: {} });
  });
});

describe('tile props validation on the deck', () => {
  it('marks bad props and unknown types (Save stays off), like the daemon', () => {
    expect(tilePropsProblem(btn('a', 0))).toBeUndefined();
    expect(tilePropsProblem({ type: 'button', props: { x: 1 } })).toMatch(
      /^props: Unknown setting: x/,
    );
    expect(tilePropsProblem({ type: 'hologram', props: {} })).toBe('Unknown tile type "hologram"');
    const c = configWith([btn('a', 0, { props: { x: 1 } }), btn('b', 1)]);
    expect([...invalidTiles(c, () => undefined).keys()]).toEqual(['a']);
  });
});

describe('Button parity (rendered through the registry)', () => {
  it('looks like before: colour, icon, label, aria-disabled without an action', () => {
    render(
      <Grid
        page={page([
          btn('a', 0, {
            icon: 'globe',
            color: '#ef4444',
            action: { connector: 'web.open', params: {} },
          }),
          btn('b', 1),
        ])}
      />,
    );
    const a = screen.getByRole('button', { name: 'A' });
    expect(a.tagName).toBe('BUTTON');
    expect(a.getAttribute('data-color')).toBe('#ef4444');
    expect(a.getAttribute('aria-disabled')).toBeNull();
    expect(a.querySelector('svg')).not.toBeNull();
    expect(a.style.gridColumn).toBe('1 / span 1');
    const b = screen.getByRole('button', { name: 'B' });
    expect(b.getAttribute('aria-disabled')).toBe('true');
    expect(b.className).toContain('aria-disabled:opacity-40');
  });

  it('press feedback: busy → ok, and the action runs', async () => {
    let finish: (r: unknown) => void = () => {};
    invokeTile.mockReturnValueOnce(new Promise((r) => (finish = r)));
    render(<Grid page={page([btn('a', 0, { action: { connector: 'web.open', params: {} } })])} />);
    const a = screen.getByRole('button', { name: 'A' });
    fireEvent.click(a);
    expect(a.getAttribute('data-flash')).toBe('busy');
    expect(a.className).toContain('deck-flash-busy');
    await act(async () => finish({ type: 'result', reqId: 'x', ok: true }));
    expect(a.getAttribute('data-flash')).toBe('ok');
    expect(invokeTile).toHaveBeenCalledWith('a', expect.any(Number));
  });

  it('flow.page switches on the phone, never sent to the PC', () => {
    const onNavigate = vi.fn(() => true);
    render(
      <Grid
        page={page([btn('a', 0, { action: { connector: 'flow.page', params: { pageId: 'x' } } })])}
        onNavigate={onNavigate}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'A' }));
    expect(onNavigate).toHaveBeenCalledWith({ pageId: 'x' });
    expect(invokeTile).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'A' }).getAttribute('data-flash')).toBe('ok');
  });

  it('offline: the button is disabled', () => {
    render(
      <Grid
        page={page([btn('a', 0, { action: { connector: 'web.open', params: {} } })])}
        disabled
      />,
    );
    expect((screen.getByRole('button', { name: 'A' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('disabled and unknown tile types on the deck', () => {
  it('Button off: the tile stays visible, labelled, and does nothing when tapped', () => {
    render(
      <Grid
        page={page([btn('a', 0, { action: { connector: 'web.open', params: {} } })])}
        enabled={new Set()}
      />,
    );
    const a = screen.getByRole('button', { name: 'A (Add-on off)' });
    expect(a.getAttribute('aria-disabled')).toBe('true');
    expect(a.getAttribute('data-inert')).toBe('off');
    expect(within(a).getByText('Add-on off')).toBeTruthy();
    fireEvent.click(a);
    expect(invokeTile).not.toHaveBeenCalled();
  });

  it('a type this deck does not know shows as "Unknown tile"', () => {
    render(<Grid page={page([btn('a', 0, { type: 'hologram' })])} />);
    expect(
      screen.getByRole('button', { name: 'A (Unknown tile)' }).getAttribute('data-inert'),
    ).toBe('unknown');
  });
});

describe('editor with Button off', () => {
  const openEditor = (settings: Config['settings']) => {
    act(() => deliver({ type: 'config.updated', config: configWith([btn('a', 0)], settings) }));
    act(() => store.getState().edit());
    render(<EditableDeck canEdit>play</EditableDeck>);
  };

  it('"+" lists Button with its description when on', () => {
    openEditor({});
    fireEvent.click(screen.getByRole('button', { name: 'Add tile at column 2, row 1' }));
    const sheet = screen.getByRole('dialog', { name: 'Add tile' });
    expect(within(sheet).getByText('Button')).toBeTruthy();
    expect(within(sheet).getByText(TILE_TYPES.button.description)).toBeTruthy();
    expect(screen.queryByTestId('tile-inert')).toBeNull();
  });

  it('off: hidden from "+", existing tiles badged, the inspector explains', () => {
    openEditor({ enabledAddons: [] });
    expect(screen.getByTestId('tile-inert').textContent).toBe('Add-on off');
    fireEvent.click(screen.getByRole('button', { name: 'Add tile at column 2, row 1' }));
    const sheet = screen.getByRole('dialog', { name: 'Add tile' });
    expect(within(sheet).queryByText('Button')).toBeNull();
    expect(within(sheet).getByText(/Every add-on is switched off/)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));

    fireEvent.click(screen.getByLabelText('Tile A'));
    const inspector = screen.getByRole('dialog', { name: 'Edit button' });
    expect(within(inspector).getByRole('alert').textContent).toMatch(/Button add-on is off/);
  });

  it('"+" hides a type the PC does not list', () => {
    act(() => deliverCatalog({ type: 'catalog', connectors: [], tileTypes: [] }));
    openEditor({});
    fireEvent.click(screen.getByRole('button', { name: 'Add tile at column 2, row 1' }));
    expect(screen.getByText(/Every add-on is switched off/)).toBeTruthy();
    act(() => deliverCatalog({ type: 'catalog', connectors: [], tileTypes: tileTypeInfos() }));
    expect(catalog.getState().tileTypes).toHaveLength(TILE_TYPE_IDS.length);
  });
});

describe('Settings → Add-ons', () => {
  it('Settings has an "Add-ons" entry', () => {
    const onAddons = vi.fn();
    render(
      <SettingsSheet
        conn="open"
        profiles={[]}
        settings={{
          vibration: true,
          effectsVolume: 50,
          voiceVolume: 70,
          voiceURI: '',
          keepAwake: true,
          autoSwitch: true,
          focusPopup: true,
          connection: 'auto',
          alertDone: true,
          alertNeedsInput: true,
          alertLimit: true,
          alertSubagent: true,
          alertError: true,
          sayTitles: true,
        }}
        update={() => {}}
        onClose={() => {}}
        onAddons={onAddons}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Add-ons/ }));
    expect(onAddons).toHaveBeenCalledOnce();
  });

  it('shows each type with its description and toggles it', () => {
    const onToggle = vi.fn();
    const c = configWith([btn('a', 0), btn('b', 1)]);
    const { rerender } = render(
      <AddonsSheet config={c} pcTypes={tileTypeInfos()} onToggle={onToggle} onClose={() => {}} />,
    );
    const dialog = screen.getByRole('dialog', { name: 'Add-ons' });
    expect(within(dialog).getByText(TILE_TYPES.button.description)).toBeTruthy();
    expect(within(dialog).getByText('2 tiles in your layout')).toBeTruthy();
    const sw = within(dialog).getByRole('switch', { name: 'Button' });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    expect(onToggle).toHaveBeenCalledWith('button', false);

    rerender(
      <AddonsSheet
        config={setAddonEnabled(c, 'button', false)}
        pcTypes={tileTypeInfos()}
        onToggle={onToggle}
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole('switch', { name: 'Button' }).getAttribute('aria-checked')).toBe(
      'false',
    );
    expect(screen.getByText(/2 tiles in your layout \(shown as off\)/)).toBeTruthy();
  });

  it('offline: switches are disabled with a hint; a type the PC lacks is flagged', () => {
    render(<AddonsSheet config={configWith([])} pcTypes={[]} onClose={() => {}} />);
    expect((screen.getByRole('switch', { name: 'Button' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText(/Connect to the PC/)).toBeTruthy();
    expect(screen.getAllByText(/The PC doesn't support this yet/)).toHaveLength(
      TILE_TYPE_IDS.length,
    );
  });

  it('closes with the sticky ✕', () => {
    const onClose = vi.fn();
    render(<AddonsSheet config={null} pcTypes={null} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('tileCounts counts across profiles and pages', () => {
    expect(tileCounts(configWith([btn('a', 0), btn('b', 1)]))).toEqual(new Map([['button', 2]]));
    expect(tileCounts(null)).toEqual(new Map());
  });
});
