import { describe, expect, it } from 'vitest';
import { Config, TILE_TYPES, enabledTileTypes, tileTypeInfos } from './index.js';

const withTile = (tile: Record<string, unknown>, settings: unknown = {}) => ({
  version: 1,
  rev: 0,
  activeProfileId: 'p',
  profiles: [
    {
      id: 'p',
      name: 'P',
      pages: [
        {
          id: 'g',
          name: 'G',
          grid: { cols: 4, rows: 4 },
          tiles: [{ id: 't', type: 'button', pos: { x: 0, y: 0, w: 1, h: 1 }, props: {}, ...tile }],
        },
      ],
    },
  ],
  contextRules: [],
  settings,
});

const issues = (input: unknown) => {
  const r = Config.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('tile props by type', () => {
  it('accepts a button with empty props, and with props left out', () => {
    expect(issues(withTile({}))).toEqual([]);
    const c = withTile({});
    delete (c.profiles[0]!.pages[0]!.tiles[0] as { props?: unknown }).props;
    expect(issues(c)).toEqual([]);
  });

  it('rejects props a button does not have, pointing at the field', () => {
    expect(issues(withTile({ props: { source: 'cpu' } }))).toEqual([
      expect.stringMatching(/^profiles\.0\.pages\.0\.tiles\.0\.props: .*source/),
    ]);
  });

  it('rejects an unknown tile type', () => {
    expect(issues(withTile({ type: 'hologram' }))).toEqual([
      'profiles.0.pages.0.tiles.0.type: Unknown tile type hologram',
    ]);
  });
});

describe('settings.enabledAddons', () => {
  it('is optional; absent means each type its default (all but Trackpad and Keyboard on)', () => {
    expect(issues(withTile({}, {}))).toEqual([]);
    expect([...enabledTileTypes({})]).toEqual([
      'button',
      'status',
      'claude-sessions',
      'slider',
      'folder',
      'page-link',
    ]);
    expect(TILE_TYPES.button.defaultEnabled).toBe(true);
  });

  it('an empty list switches everything off; unknown names are dropped', () => {
    expect(issues(withTile({}, { enabledAddons: [] }))).toEqual([]);
    expect([...enabledTileTypes({ enabledAddons: [] })]).toEqual([]);
    expect([...enabledTileTypes({ enabledAddons: ['button', 'nope'] })]).toEqual(['button']);
  });

  it('rejects unknown add-on names and unknown settings', () => {
    expect(issues(withTile({}, { enabledAddons: ['hologram'] }))).toHaveLength(1);
    expect(issues(withTile({}, { theme: 'dark' }))).toHaveLength(1);
  });
});

describe('tileTypeInfos (catalog.tileTypes)', () => {
  it('lists every type with its title and description', () => {
    expect(tileTypeInfos()).toEqual([
      {
        type: 'button',
        title: 'Button',
        description: TILE_TYPES.button.description,
        defaultEnabled: true,
      },
      {
        type: 'status',
        title: 'Status',
        description: TILE_TYPES.status.description,
        defaultEnabled: true,
      },
      {
        type: 'claude-sessions',
        title: 'Claude sessions',
        description: TILE_TYPES['claude-sessions'].description,
        defaultEnabled: true,
      },
      {
        type: 'slider',
        title: 'Slider',
        description: TILE_TYPES.slider.description,
        defaultEnabled: true,
      },
      {
        type: 'trackpad',
        title: 'Trackpad',
        description: TILE_TYPES.trackpad.description,
        defaultEnabled: false,
      },
      {
        type: 'keyboard',
        title: 'Keyboard',
        description: TILE_TYPES.keyboard.description,
        defaultEnabled: false,
      },
      {
        type: 'folder',
        title: 'Folder',
        description: TILE_TYPES.folder.description,
        defaultEnabled: true,
      },
      {
        type: 'page-link',
        title: 'Page link',
        description: TILE_TYPES['page-link'].description,
        defaultEnabled: true,
      },
    ]);
  });
});
