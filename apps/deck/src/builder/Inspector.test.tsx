// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  tileTypeInfos,
  type CatalogEntry,
  type ClientMessage,
  type Config,
  type ServerMessage,
  type Tile,
} from '@controllerdeck/protocol';
import catalog from './fixtures/catalog.json';
import sequenceAction from './fixtures/sequence-action.json';

// No real socket and no real connectors: invokes are recorded, options answered from here.
const invoke = vi.fn();
vi.mock('../net/socket', () => ({ socket: { invoke, invokeTile: vi.fn() } }));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initConfigSync } = await import('../state/config');
const { initCatalogSync } = await import('../state/catalog');
const { EditableDeck } = await import('./EditableDeck');
const { SchemaForm } = await import('./form/SchemaForm');
const { shownPage } = await import('../state/nav');
// No local pick: the default profile's first page.
const currentPage = (c: Parameters<typeof shownPage>[0]) =>
  shownPage(c, { profileId: null, pageByProfile: {} });
const { defaultsFor, validateParams } = await import('./validate');

const entries = catalog as CatalogEntry[];
const entry = (id: string) => entries.find((e) => e.id === id)!;
const byId = (id: string) => entries.find((e) => e.id === id);

const OPTIONS: Record<string, { value: string; label: string; icon?: string }[]> = {
  'apps.launch:app': [
    { value: 'org.mozilla.firefox.desktop', label: 'Firefox', icon: 'org.mozilla.firefox' },
    { value: 'org.gnome.Nautilus.desktop', label: 'Files' },
  ],
  'scripts.run:script': [],
  'terminal.new:cwd@~': [{ value: '~/Projects', label: 'Projects' }],
  'terminal.new:cwd@~/Projects': [{ value: '~/Projects/deck', label: 'deck' }],
};

const sent: ClientMessage[] = [];
const listeners = new Set<(m: ServerMessage) => void>();
const deliver = (m: ServerMessage) => listeners.forEach((fn) => fn(m));
const fakeSocket = {
  send: (m: ClientMessage) => {
    sent.push(m);
    if (m.type === 'catalog.options') {
      const key = `${m.connector}:${m.field}${m.path ? `@${m.path}` : ''}`;
      queueMicrotask(() =>
        deliver({ type: 'catalog.options.result', reqId: m.reqId, items: OPTIONS[key] ?? [] }),
      );
    }
    return true;
  },
  onMessage: (fn: (m: ServerMessage) => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  onState: () => () => {},
};
const store = initConfigSync(fakeSocket);
initCatalogSync(fakeSocket);

let rev = 10;
function configWith(tiles: Tile[]): Config {
  return {
    version: 1,
    rev: rev++,
    activeProfileId: 'p',
    profiles: [
      {
        id: 'p',
        name: 'P',
        pages: [{ id: 'main', name: 'Main', grid: { cols: 3, rows: 3 }, tiles }],
      },
    ],
    contextRules: [],
    settings: {},
  };
}
const tile = (id: string, x: number, y: number, extra: Partial<Tile> = {}): Tile => ({
  id,
  type: 'button',
  pos: { x, y, w: 1, h: 1 },
  label: id === 'a' ? 'New' : id.toUpperCase(),
  props: {},
  ...extra,
});

/** Opens edit mode on a fresh config and taps tile `id`. */
function openInspector(tiles: Tile[], id = 'a') {
  act(() => store.getState().discard());
  act(() => deliver({ type: 'config.updated', config: configWith(tiles) }));
  act(() => store.getState().edit());
  render(<EditableDeck canEdit>play</EditableDeck>);
  fireEvent.click(
    screen.getByLabelText(new RegExp(`^Tile ${tiles.find((t) => t.id === id)!.label}$`)),
  );
  return screen.getByRole('dialog', { name: 'Edit button' });
}
const draftTile = (id = 'a') => currentPage(store.getState().draft)!.tiles.find((t) => t.id === id);
const saveButton = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;

/** Action picker: open the category, pick the connector by title. */
function pickAction(category: string, title: string, scope: HTMLElement = document.body) {
  const picker = within(scope).getAllByTestId('action-picker').at(-1)!;
  fireEvent.click(within(picker).getByRole('button', { name: new RegExp(`^${category}`) }));
  fireEvent.click(within(picker).getByRole('button', { name: new RegExp(`^${title}`) }));
}

beforeEach(() => {
  act(() => deliver({ type: 'catalog', connectors: entries, tileTypes: tileTypeInfos() }));
  invoke.mockReset();
  sent.length = 0;
});
afterEach(cleanup);

describe('validateParams', () => {
  it('uses the newest catalog: a field the PC added is not an "unknown setting"', () => {
    const now = entry('web.open');
    const props = now.paramsSchema.properties as Record<string, unknown>;
    // The phone's cached catalog, from before the daemon added the Browser field.
    const old = {
      ...now,
      paramsSchema: { ...now.paramsSchema, properties: { url: props.url } },
    };
    const lookup = (id: string) => (id === 'web.open' ? old : byId(id));
    const p = { url: 'https://a.b', browser: 'app.zen_browser.zen.desktop' };
    expect(validateParams(old, p, lookup)).toEqual({ '': 'Unknown setting: browser' });
    expect(validateParams(now, p, byId)).toEqual({});
  });
});

describe('SchemaForm from the real catalog', () => {
  const renderForm = (id: string, value: Record<string, unknown> = defaultsFor(entry(id))) => {
    const onChange = vi.fn();
    const errors = validateParams(entry(id), value, byId);
    render(<SchemaForm entry={entry(id)} value={value} onChange={onChange} errors={errors} />);
    return onChange;
  };

  it('string → text box, enum → segmented buttons; defaults applied; optional text', () => {
    const onChange = renderForm('clipboard.paste');
    const text = screen.getByLabelText(/Text/) as HTMLInputElement;
    expect(text.tagName).toBe('TEXTAREA'); // maxLength 65536 → multi-line
    expect(screen.queryByText('required')).toBeNull(); // empty text = just press the paste keys
    expect(screen.getByRole('radio', { name: 'Ctrl+V' }).getAttribute('aria-checked')).toBe('true');
    expect(defaultsFor(entry('clipboard.paste'))).toEqual({ pasteWith: 'Ctrl+V' });
    fireEvent.change(text, { target: { value: 'hi' } });
    expect(onChange).toHaveBeenCalledWith({ pasteWith: 'Ctrl+V', text: 'hi' });
  });

  it('integer with min/max → number box; boolean → switch; long enum → select', () => {
    const onChange = renderForm('audio.volume', { mode: 'up', step: 5 });
    const step = screen.getByLabelText(/Step/) as HTMLInputElement;
    expect(step.type).toBe('number');
    expect(step.min).toBe('1');
    expect(step.max).toBe('20');
    fireEvent.change(step, { target: { value: '7' } });
    expect(onChange).toHaveBeenLastCalledWith({ mode: 'up', step: 7 });
    cleanup();

    renderForm('window.move-to-workspace', { workspace: 2 });
    expect(
      screen.getByRole('switch', { name: /Follow the window/ }).getAttribute('aria-checked'),
    ).toBe('false');
    cleanup();

    renderForm('web.search');
    expect((screen.getByLabelText(/Search engine/) as HTMLSelectElement).value).toBe('0'); // google
  });

  it('defaults are pre-filled for every connector that has them', () => {
    expect(defaultsFor(entry('web.search'))).toEqual({ engine: 'google' });
    expect(defaultsFor(entry('system.screenshot'))).toEqual({ mode: 'interactive' });
    expect(defaultsFor(entry('flow.sequence'))).toEqual({ stopOnError: true, steps: [] });
    expect(defaultsFor(entry('keys.combo'))).toEqual({});
  });

  it('app picker lists apps from catalog.options; picking one sets the value', async () => {
    const onChange = renderForm('apps.launch', {});
    expect(screen.getByText('Loading from the PC…')).toBeTruthy();
    await act(async () => {});
    expect(sent).toContainEqual(
      expect.objectContaining({ type: 'catalog.options', connector: 'apps.launch', field: 'app' }),
    );
    fireEvent.click(screen.getByRole('option', { name: /Firefox/ }));
    expect(onChange).toHaveBeenCalledWith({ app: 'org.mozilla.firefox.desktop' });
  });

  it('script picker explains where scripts go when there are none', async () => {
    renderForm('scripts.run', {});
    await act(async () => {});
    expect(
      screen.getByText(/No scripts found in ~\/\.config\/controllerdeck\/scripts/),
    ).toBeTruthy();
  });

  it('folder field: type ~/… or browse the home folder on the PC', async () => {
    const onChange = renderForm('terminal.new', {});
    fireEvent.click(screen.getByRole('button', { name: /Browse/ }));
    await act(async () => {});
    expect(screen.getByTestId('folder-path').textContent).toBe('~');
    fireEvent.click(screen.getByRole('button', { name: /Projects/ }));
    await act(async () => {});
    expect(screen.getByTestId('folder-path').textContent).toBe('~/Projects');
    expect(sent).toContainEqual(expect.objectContaining({ field: 'cwd', path: '~/Projects' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use this folder' }));
    expect(onChange).toHaveBeenCalledWith({ cwd: '~/Projects' });
  });

  it('every connector renders without crashing', () => {
    for (const e of entries) {
      render(<SchemaForm entry={e} value={defaultsFor(e)} onChange={() => {}} errors={{}} />);
      cleanup();
    }
  });
});

describe('tile inspector', () => {
  it('replaces the tile menu: edits label, icon and colour live in the draft; Delete works', () => {
    const dialog = openInspector([tile('a', 0, 0), tile('b', 1, 0)]);
    fireEvent.change(within(dialog).getByPlaceholderText('Text on the button'), {
      target: { value: 'Hello' },
    });
    expect(draftTile()!.label).toBe('Hello');
    expect(within(dialog).getByTestId('tile-preview').textContent).toContain('Hello');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose an icon' }));
    for (const q of ['terminal', 'search', 'play']) {
      fireEvent.change(within(dialog).getByLabelText('Search icons'), { target: { value: q } });
      expect(within(dialog).getByRole('button', { name: `Icon ${q}` })).toBeTruthy();
    }
    fireEvent.click(within(dialog).getByRole('button', { name: 'Icon play' }));
    expect(draftTile()!.icon).toBe('play');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Emoji' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Emoji 🚀' }));
    expect(draftTile()!.icon).toBe('🚀');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Colour pink' }));
    expect(draftTile()!.color).toBe('#ec4899');
    expect(within(dialog).getByTestId('tile-preview').getAttribute('data-color')).toBe('#ec4899');
    fireEvent.click(within(dialog).getByRole('button', { name: /Automatic/ }));
    expect(draftTile()!.color).toBeUndefined();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(draftTile()).toBeUndefined();
    expect(screen.queryByRole('dialog', { name: 'Edit button' })).toBeNull();
    expect(saveButton().disabled).toBe(false);
  });

  it('size respects the grid and other tiles', () => {
    // a at (0,0); b at (1,0) blocks growing a to the right; below is free.
    const dialog = openInspector([tile('a', 0, 0), tile('b', 1, 0)]);
    const bigger = (what: string) =>
      within(dialog).getByRole('button', { name: `Bigger ${what}` }) as HTMLButtonElement;
    expect(bigger('width').disabled).toBe(true);
    expect(within(dialog).getByText(/Another button is in the way/)).toBeTruthy();
    fireEvent.click(bigger('height'));
    fireEvent.click(bigger('height'));
    expect(draftTile()!.pos).toEqual({ x: 0, y: 0, w: 1, h: 3 });
    expect(bigger('height').disabled).toBe(true); // grid is 3 rows
    fireEvent.click(within(dialog).getByRole('button', { name: 'Smaller height' }));
    expect(draftTile()!.pos.h).toBe(2);
  });
});

describe('action picker + validation', () => {
  it('picks a connector, pre-fills defaults and the tile name/icon', () => {
    const dialog = openInspector([tile('a', 0, 0)]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose an action' }));
    pickAction('Web', 'Web search', dialog);
    expect(draftTile()).toMatchObject({
      label: 'Web search',
      icon: 'search',
      action: { connector: 'web.search', params: { engine: 'google' } },
    });
    expect(saveButton().disabled).toBe(false);
  });

  it('search finds actions across categories', () => {
    const dialog = openInspector([tile('a', 0, 0)]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose an action' }));
    fireEvent.change(within(dialog).getByLabelText('Search actions'), {
      target: { value: 'volume' },
    });
    expect(within(dialog).getByRole('button', { name: /^Volume/ })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: /^Lock/ })).toBeNull();
  });

  it('invalid input shows inline errors and blocks Save until fixed', () => {
    const dialog = openInspector([tile('a', 0, 0)]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose an action' }));
    pickAction('Web', 'Open URL', dialog);
    expect(within(dialog).getByText('Required')).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    expect(screen.getByText(/needs fixing before saving/)).toBeTruthy();

    const url = within(dialog).getByLabelText(/URL/);
    fireEvent.change(url, { target: { value: 'not a url' } });
    expect(within(dialog).getByText(/full web address/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    expect(
      (within(dialog).getByRole('button', { name: /Test on the PC/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    fireEvent.change(url, { target: { value: 'https://example.com' } });
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(saveButton().disabled).toBe(false);
  });

  it('key combo: chips + key selector produce Ctrl+Shift+T', () => {
    const dialog = openInspector([tile('a', 0, 0)]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose an action' }));
    pickAction('Keys', 'Key combo', dialog);
    expect(saveButton().disabled).toBe(true); // no keys yet
    fireEvent.click(within(dialog).getByRole('button', { name: 'Shift' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ctrl' }));
    fireEvent.change(within(dialog).getByLabelText('Key'), { target: { value: 'T' } });
    expect(draftTile()!.action).toEqual({
      connector: 'keys.combo',
      params: { combo: 'Ctrl+Shift+T' },
    });
    expect(within(dialog).getByTestId('combo-preview').textContent).toBe('Ctrl+Shift+T');
    expect(saveButton().disabled).toBe(false);
  });

  it('Test runs invoke{connector, params} with the normal timeout and shows the result', async () => {
    invoke.mockResolvedValue({ type: 'result', reqId: 'r', ok: true });
    const dialog = openInspector([
      tile('a', 0, 0, { action: { connector: 'keys.combo', params: { combo: 'Alt+Left' } } }),
    ]);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /Test on the PC/ }));
    });
    expect(invoke).toHaveBeenCalledWith('keys.combo', { combo: 'Alt+Left' }, 5000);
    expect(within(dialog).getByRole('button', { name: /It worked/ })).toBeTruthy();

    invoke.mockResolvedValue({
      type: 'result',
      reqId: 'r',
      ok: false,
      error: 'ydotoold not running',
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /It worked|Test on the PC/ }));
    });
    expect(within(dialog).getByText(/Test failed: ydotoold not running/)).toBeTruthy();
  });

  it('a sequence of 3 steps can be built, reordered and saved (and the result is server-valid)', () => {
    const dialog = openInspector([tile('a', 0, 0)]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose an action' }));
    pickAction('Flow', 'Sequence', dialog);
    expect(within(dialog).getByText('Add at least one step')).toBeTruthy();

    // Step 1: key combo Ctrl+L.
    fireEvent.click(within(dialog).getByRole('button', { name: /Add action/ }));
    pickAction('Keys', 'Key combo', within(dialog).getByTestId('step-1'));
    const s1 = within(dialog).getByTestId('step-1');
    fireEvent.click(within(s1).getByRole('button', { name: 'Ctrl' }));
    fireEvent.change(within(s1).getByLabelText('Key'), { target: { value: 'L' } });
    // Step 2: wait 250 ms.
    fireEvent.click(within(dialog).getByRole('button', { name: /Add wait/ }));
    fireEvent.click(
      within(within(dialog).getByTestId('step-2')).getByRole('button', { name: '250 ms' }),
    );
    // Step 3: type text.
    fireEvent.click(within(dialog).getByRole('button', { name: /Add action/ }));
    pickAction('Keys', 'Type text', within(dialog).getByTestId('step-3'));
    expect(saveButton().disabled).toBe(true); // step 3 text is required
    fireEvent.change(within(within(dialog).getByTestId('step-3')).getByLabelText(/Text/), {
      target: { value: 'hello' },
    });

    // Reorder: move the typing step above the wait.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move step 3 up' }));
    expect(draftTile()!.action).toEqual(sequenceAction);
    expect(saveButton().disabled).toBe(false);

    act(() => {
      fireEvent.click(saveButton());
    });
    const put = sent.find((m) => m.type === 'config.put') as { config: Config } | undefined;
    expect(put?.config.profiles[0]!.pages[0]!.tiles[0]!.action).toEqual(sequenceAction);
  });

  it('shows the daemon config.invalid error next to the right tile', () => {
    openInspector([
      tile('a', 0, 0, { action: { connector: 'files.open-folder', params: { path: '~/nope' } } }),
    ]);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    });
    act(() => {
      store.getState().setDraft(structuredClone(store.getState().draft!)); // make it dirty-safe
      store.getState().save();
    });
    act(() =>
      deliver({
        type: 'config.invalid',
        error: 'tile a: invalid_params: path: Folder does not exist',
      }),
    );
    expect(screen.getByLabelText('Tile New').getAttribute('data-invalid')).toBe('true');
    fireEvent.click(screen.getByLabelText('Tile New'));
    expect(
      screen.getByText(/The PC refused this button: invalid_params: path: Folder does not exist/),
    ).toBeTruthy();
  });
});
