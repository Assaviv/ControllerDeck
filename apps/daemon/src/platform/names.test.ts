import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Only `platform/` may know the tools and services of a system (07/01): everything else has to
// work with any implementation of the platform.
const SRC = join(import.meta.dirname, '..');

const TOOLS = [
  ...['wpctl', 'pactl', 'playerctl', 'brightnessctl', 'ydotool', 'wtype', 'gio', 'xdg-open'],
  ...['gtk-launch', 'gdbus', 'busctl', 'qdbus', 'kdotool', 'notify-send', 'wl-copy', 'wl-paste'],
  ...['loginctl', 'systemctl', 'systemd-run', 'python3?', 'ptyxis', 'gnome-terminal', 'konsole'],
  ...['kgx', 'alacritty', 'kitty', 'ghostty', 'xterm', 'systemd'],
  ...['swaymsg', 'hyprctl', 'swaylock', 'hyprlock', 'grim', 'slurp', '/dev/tty'],
];
const NAMES = new RegExp(
  `(?<![\\w-])(?:${TOOLS.join('|')})(?![\\w-])|\\borg\\.(?:gnome|kde|freedesktop|bluez)\\b|/org/|/proc/|dbus`,
  'i',
);

/** The code without its comments, which may name a tool as an example. */
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

/** `file: line` for every line that names one. */
const found = (file: string, text: string) =>
  code(text)
    .split('\n')
    .filter((line) => NAMES.test(line))
    .map((line) => `${file}: ${line.trim()}`);

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(
  (f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !/^(platform|test)\//.test(f),
);

describe('names of tools and desktop services', () => {
  it('are only in platform/', () => {
    expect(files).toContain('connectors/media/volume.connector.ts');
    expect(files).toContain('status/index.ts');
    expect(files.flatMap((f) => found(f, readFileSync(join(SRC, f), 'utf8')))).toEqual([]);
  });

  it.each([
    "await ctx.exec('wpctl', ['set-mute']);",
    "run('/usr/bin/python3', ['-I']);",
    "const BUS = 'org.gnome.Shell.Screenshot';",
    "readFile('/proc/stat')",
    "import dbus from 'dbus-next';",
  ])('would be found: %s', (line) => {
    expect(found('x.ts', `// a comment\n${line}`)).toEqual([`x.ts: ${line}`]);
  });
});
