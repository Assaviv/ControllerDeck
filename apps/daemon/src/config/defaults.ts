import type { Config } from '@controllerdeck/protocol';

/**
 * Written on first run when no config file exists.
 * TODO 03/06: replace with the "Dev" starter profile from `starter.ts`.
 */
export function defaultConfig(): Config {
  return {
    version: 1,
    rev: 0,
    activeProfileId: 'default',
    profiles: [
      {
        id: 'default',
        name: 'Default',
        pages: [
          {
            id: 'main',
            name: 'Main',
            grid: { cols: 4, rows: 6 },
            tiles: [
              {
                id: 'google',
                type: 'button',
                pos: { x: 0, y: 0, w: 1, h: 1 },
                label: 'Google',
                icon: 'globe',
                props: {},
                action: { connector: 'web.open', params: { url: 'https://www.google.com' } },
              },
              {
                id: 'search',
                type: 'button',
                pos: { x: 1, y: 0, w: 1, h: 1 },
                label: 'Search',
                icon: 'search',
                props: {},
                action: { connector: 'web.search', params: { engine: 'google' } },
              },
            ],
          },
        ],
      },
    ],
    contextRules: [],
    settings: {},
  };
}
