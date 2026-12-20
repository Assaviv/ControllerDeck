import type { WindowInfo } from '@controllerdeck/protocol';
import type { DesktopEntryIndex } from '../connectors/apps/desktop-entries.js';

/**
 * The friendly name of a window's app ("Visual Studio Code"), from the installed .desktop
 * files: by the app id GNOME reports, then by `StartupWMClass`, then `<wmClass>.desktop`.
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
