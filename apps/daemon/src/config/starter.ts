import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Config, Tile } from '@controllerdeck/protocol';

type Btn = [id: string, label: string, icon: string, connector: string, params?: object];

/** Lays buttons out left to right, `cols` per row. */
function grid(cols: number, buttons: Btn[]): Tile[] {
  return buttons.map(([id, label, icon, connector, params = {}], i) => ({
    id,
    type: 'button',
    pos: { x: i % cols, y: Math.floor(i / cols), w: 1, h: 1 },
    label,
    icon,
    props: {},
    action: { connector, params: { ...params } },
  }));
}

/**
 * The "Dev" starter profile, written on first run (no config file). Folder fields must
 * exist, so the projects folder falls back to `~` when `~/Repositories` is missing.
 */
export function starterConfig(home = homedir()): Config {
  const projects = existsSync(join(home, 'Repositories')) ? '~/Repositories' : '~';
  return {
    version: 1,
    rev: 0,
    activeProfileId: 'dev',
    profiles: [
      {
        id: 'dev',
        name: 'Dev',
        pages: [
          {
            id: 'dev-main',
            name: 'Main',
            grid: { cols: 3, rows: 5 },
            tiles: grid(3, [
              ['s-back', 'Back', 'arrow-left', 'keys.combo', { combo: 'Alt+Left' }],
              ['s-forward', 'Forward', 'arrow-right', 'keys.combo', { combo: 'Alt+Right' }],
              ['s-terminal', 'Terminal', 'terminal', 'terminal.new'],
              [
                's-claude',
                'Claude',
                'bot',
                'claude.open',
                { project: projects, args: '--continue' },
              ],
              ['s-search', 'Google', 'search', 'web.search', { engine: 'google' }],
              ['s-vscode', 'VS Code', 'code', 'dev.open-in-vscode', { folder: projects }],
              ['s-play', 'Play/Pause', 'play', 'media.control', { action: 'play-pause' }],
              ['s-voldown', 'Vol −', 'volume-1', 'audio.volume', { mode: 'down', step: 5 }],
              ['s-volup', 'Vol +', 'volume', 'audio.volume', { mode: 'up', step: 5 }],
              ['s-lock', 'Lock', 'lock', 'system.lock'],
              ['s-shot', 'Screenshot', 'camera', 'system.screenshot', { mode: 'interactive' }],
              ['s-more', 'More', 'chevron-right', 'flow.page', { pageId: 'dev-more' }],
            ]),
          },
          {
            id: 'dev-more',
            name: 'More',
            grid: { cols: 3, rows: 5 },
            tiles: grid(3, [
              ['s-github', 'GitHub', 'globe', 'web.search', { engine: 'github' }],
              ['s-clip', 'PC clipboard', 'clipboard', 'clipboard.to-phone'],
              [
                's-snippet',
                'Paste snippet',
                'clipboard-paste',
                'clipboard.paste',
                { text: 'Thanks!' },
              ],
              ['s-mic', 'Mute mic', 'mic-off', 'audio.mic-mute'],
              ['s-main', 'Main', 'chevron-left', 'flow.page', { pageId: 'dev-main' }],
            ]),
          },
        ],
      },
    ],
    contextRules: [],
    settings: {},
  };
}
