import { z } from 'zod';
import type { ConnectorContext } from '../define.js';
import { ConnectorError } from '../define.js';
import { DESKTOP_ID, desktopEntries } from '../apps/desktop-entries.js';

/**
 * Optional "open in this browser" param for web connectors: a desktop id of an installed
 * app that handles https links. Empty means the PC's default browser.
 */
export const browserParam = z
  .string()
  .max(255)
  .regex(DESKTOP_ID, 'Not a desktop id')
  .refine((id) => desktopEntries().get(id)?.browser === true, 'Not an installed browser')
  .optional()
  .describe('Browser (empty: the default browser)')
  .meta({ widget: 'app-picker' });

/** Picker options: installed browsers, by name. */
export async function browserOptions() {
  return desktopEntries()
    .list()
    .filter((e) => e.browser)
    .slice(0, 200)
    .map((e) => ({
      value: e.id,
      label: e.name.slice(0, 200),
      ...(e.icon && e.icon.length <= 512 ? { icon: e.icon } : {}),
    }));
}

/** Opens an http(s) `url` in `browser`, or in the default browser when unset. */
export async function openUrl(ctx: ConnectorContext, url: string, browser?: string) {
  if (!browser) return ctx.open(url);
  // Re-check at run time: the browser may have been uninstalled since the tile was saved.
  if (desktopEntries().get(browser)?.browser !== true)
    throw new ConnectorError(`Browser not installed: ${browser}`);
  // gtk-launch passes the URL to the app's Exec line (%u), like the desktop does.
  await ctx.exec('gtk-launch', [browser, url], { ignoreOutput: true });
}
