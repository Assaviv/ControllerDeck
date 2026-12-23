import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  DESKTOP_ID,
  DesktopEntryIndex,
  defaultApplicationDirs,
  parseDesktopEntry,
  scanApplications,
} from './desktop-entries.js';

const entry = (name: string, extra = '') =>
  `[Desktop Entry]\nType=Application\nName=${name}\nExec=${name.toLowerCase()} %U\nIcon=${name.toLowerCase()}\n${extra}`;

const tmp = await mkdtemp(join(tmpdir(), 'cd-desktop-'));
afterAll(() => rm(tmp, { recursive: true, force: true }));

describe('parseDesktopEntry', () => {
  it('reads the main group only, ignores locales and comments, unescapes', () => {
    const p = parseDesktopEntry(
      [
        '# comment',
        '[Desktop Entry]',
        'Type=Application',
        'Name=My\\sApp',
        'Name[de]=Meine App',
        'Exec=myapp --flag %F',
        'NoDisplay=true',
        'OnlyShowIn=GNOME;KDE;',
        'StartupWMClass=myapp',
        '[Desktop Action new]',
        'Name=Other',
        'Exec=evil',
      ].join('\n'),
    );
    expect(p).toMatchObject({
      type: 'Application',
      name: 'My App',
      exec: 'myapp --flag %F',
      noDisplay: true,
      hidden: false,
      onlyShowIn: ['GNOME', 'KDE'],
      startupWMClass: 'myapp',
    });
  });
});

describe('scanApplications', () => {
  it('applies precedence, Hidden masking, subdir ids and GNOME visibility', async () => {
    const user = join(tmp, 'user');
    const sys = join(tmp, 'sys');
    await mkdir(join(sys, 'kde4'), { recursive: true });
    await mkdir(user, { recursive: true });
    await writeFile(join(user, 'a.desktop'), entry('UserA'));
    await writeFile(join(sys, 'a.desktop'), entry('SysA'));
    await writeFile(join(user, 'gone.desktop'), entry('Gone', 'Hidden=true'));
    await writeFile(join(sys, 'gone.desktop'), entry('Gone'));
    await writeFile(join(sys, 'kde4', 'k.desktop'), entry('Kay'));
    await writeFile(join(sys, 'nd.desktop'), entry('NoDisp', 'NoDisplay=true'));
    await writeFile(join(sys, 'kdeonly.desktop'), entry('KdeOnly', 'OnlyShowIn=KDE;'));
    await writeFile(join(sys, 'link.desktop'), '[Desktop Entry]\nType=Link\nName=L\n');
    await writeFile(join(sys, 'readme.txt'), 'x');

    const m = scanApplications([user, sys]);
    expect(m.get('a.desktop')?.name).toBe('UserA');
    expect(m.has('gone.desktop')).toBe(false);
    expect(m.get('kde4-k.desktop')?.name).toBe('Kay');
    expect(m.get('nd.desktop')?.visible).toBe(false);
    expect(m.get('kdeonly.desktop')?.visible).toBe(false);
    expect(m.has('link.desktop')).toBe(false);

    // On another desktop, the lists in the files are read for that one.
    await writeFile(join(sys, 'notkde.desktop'), entry('NotKde', 'NotShowIn=KDE;'));
    const shown = (desktop?: string) =>
      new DesktopEntryIndex({ dirs: [sys], watch: false, desktop }).list().map((e) => e.name);
    expect(shown('kde')).toEqual(['Gone', 'Kay', 'KdeOnly', 'SysA']);
    expect(shown('gnome')).toEqual(['Gone', 'Kay', 'NotKde', 'SysA']);
    expect(shown()).toEqual(shown('gnome'));
    await rm(join(sys, 'notkde.desktop'));

    const idx = new DesktopEntryIndex({ dirs: [user, sys], watch: false });
    expect(idx.list().map((e) => e.id)).toEqual(['kde4-k.desktop', 'a.desktop']);
    expect(idx.list({ includeHidden: true })).toHaveLength(4);
    expect(idx.has('nd.desktop')).toBe(true); // launchable, just not in the picker
    expect(idx.has('nope.desktop')).toBe(false);
  });

  it('missing dirs are fine', () => {
    expect(scanApplications([join(tmp, 'does-not-exist')]).size).toBe(0);
  });
});

describe('DesktopEntryIndex watcher', () => {
  it('picks up a new .desktop file without a restart', async () => {
    const dir = join(tmp, 'watched');
    await mkdir(dir);
    const idx = new DesktopEntryIndex({ dirs: [dir] });
    try {
      expect(idx.has('new.desktop')).toBe(false); // first access scans and starts watching
      await writeFile(join(dir, 'new.desktop'), entry('New'));
      const deadline = Date.now() + 3000;
      while (!idx.has('new.desktop') && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(idx.has('new.desktop')).toBe(true);
    } finally {
      idx.close();
    }
  });
});

describe('real system (read-only)', () => {
  it('defaultApplicationDirs covers user, flatpak and system dirs', () => {
    const dirs = defaultApplicationDirs({ XDG_DATA_HOME: '/h/.local/share' });
    expect(dirs).toEqual([
      '/h/.local/share/applications',
      '/h/.local/share/flatpak/exports/share/applications',
      '/var/lib/flatpak/exports/share/applications',
      '/usr/local/share/applications',
      '/usr/share/applications',
    ]);
  });

  it.runIf(existsSync('/usr/share/applications'))(
    'parses /usr/share/applications into valid, launchable ids',
    () => {
      const idx = new DesktopEntryIndex({ watch: false });
      const apps = idx.list();
      expect(apps.length).toBeGreaterThan(5);
      for (const a of apps) {
        expect(a.id).toMatch(DESKTOP_ID);
        expect(a.name.length).toBeGreaterThan(0);
      }
      // Fedora Workstation ships these; skip quietly if they're not installed here.
      if (existsSync('/usr/share/applications/org.gnome.Nautilus.desktop')) {
        expect(idx.get('org.gnome.Nautilus.desktop')?.visible).toBe(true);
      }
    },
  );
});
