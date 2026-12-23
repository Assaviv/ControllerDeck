import type { WindowInfo } from '@controllerdeck/protocol';
import type { DesktopEntryIndex } from './desktop-entries.js';

/**
 * The friendly name of a window's app ("Visual Studio Code"), from the installed .desktop
 * files: by the app id the desktop reports, then by `StartupWMClass`, then `<wmClass>.desktop`.
 * Null when nothing matches.
 */
export function appNameFor(
  w: Pick<WindowInfo, 'appId' | 'wmClass'>,
  index: Pick<DesktopEntryIndex, 'get' | 'list'>,
): string | null {
  if (w.appId) {
    const e = index.get(w.appId) ?? index.get(`${w.appId}.desktop`);
    if (e) return e.name;
  }
  if (w.wmClass) {
    const cls = w.wmClass.toLowerCase();
    const byClass = index
      .list({ includeHidden: true })
      .find((e) => e.startupWMClass?.toLowerCase() === cls);
    if (byClass) return byClass.name;
    const e = index.get(`${w.wmClass}.desktop`);
    if (e) return e.name;
  }
  return null;
}

/**
 * The desktop id of a window's app (`org.kde.konsole.desktop`), for a desktop that reports only
 * what the window calls itself: the same order as above, whatever the case of the letters. Null
 * when no installed app matches.
 */
export function desktopIdFor(
  w: Pick<WindowInfo, 'appId' | 'wmClass'>,
  index: Pick<DesktopEntryIndex, 'get' | 'list'>,
): string | null {
  const names = [w.appId, w.wmClass].flatMap((n) => (n ? [n.replace(/\.desktop$/, '')] : []));
  for (const name of names) {
    const e = index.get(`${name}.desktop`);
    if (e) return e.id;
  }
  const lower = names.map((n) => n.toLowerCase());
  const all = lower.length ? index.list({ includeHidden: true }) : [];
  const byClass = all.find((e) => lower.includes(e.startupWMClass?.toLowerCase() ?? ''));
  const byId = () => all.find((e) => lower.includes(e.id.toLowerCase().replace(/\.desktop$/, '')));
  return (byClass ?? byId())?.id ?? null;
}
