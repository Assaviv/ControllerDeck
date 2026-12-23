import { describe, expect, it } from 'vitest';
import type { DesktopEntry } from './desktop-entries.js';
import { appNameFor, desktopIdFor } from './app-name.js';

const entries: DesktopEntry[] = [
  {
    id: 'code.desktop',
    name: 'Visual Studio Code',
    startupWMClass: 'Code',
    visible: true,
    path: '',
  },
  { id: 'org.gnome.Ptyxis.desktop', name: 'Terminal', visible: true, path: '' },
  {
    id: 'jetbrains-idea.desktop',
    name: 'IntelliJ IDEA',
    startupWMClass: 'jetbrains-idea',
    visible: true,
    path: '',
  },
];
const index = {
  get: (id: string) => entries.find((e) => e.id === id),
  list: () => entries,
};

describe('appNameFor', () => {
  it('looks up the app id GNOME reports', () => {
    expect(appNameFor({ appId: 'code.desktop', wmClass: null }, index)).toBe('Visual Studio Code');
    expect(appNameFor({ appId: 'org.gnome.Ptyxis', wmClass: null }, index)).toBe('Terminal');
  });
  it('falls back to StartupWMClass and <wmClass>.desktop', () => {
    expect(appNameFor({ appId: null, wmClass: 'jetbrains-idea' }, index)).toBe('IntelliJ IDEA');
    expect(appNameFor({ appId: 'window:12', wmClass: 'code' }, index)).toBe('Visual Studio Code');
  });
  it('returns null when nothing matches', () => {
    expect(appNameFor({ appId: null, wmClass: 'mystery' }, index)).toBeNull();
  });
});

describe('desktopIdFor', () => {
  it.each([
    [{ appId: 'org.gnome.Ptyxis', wmClass: null }, 'org.gnome.Ptyxis.desktop'],
    [{ appId: 'org.gnome.ptyxis', wmClass: null }, 'org.gnome.Ptyxis.desktop'],
    [{ appId: 'code.desktop', wmClass: 'x' }, 'code.desktop'],
    [{ appId: null, wmClass: 'jetbrains-idea' }, 'jetbrains-idea.desktop'],
    [{ appId: 'Code', wmClass: 'Code' }, 'code.desktop'],
    [{ appId: 'mystery', wmClass: null }, null],
    [{ appId: null, wmClass: null }, null],
  ])('%j → %s', (w, id) => expect(desktopIdFor(w, index)).toBe(id));
});
