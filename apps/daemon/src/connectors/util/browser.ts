import { need } from '../../platform/platform.js';
import type { ConnectorContext } from '../define.js';
import { appId, appOption } from './app-id.js';

/**
 * Optional "open in this browser" param for web connectors: an installed app that handles
 * https links. Empty means the PC's default browser.
 */
export const browserParam = appId(255)
  .optional()
  .describe('Browser (empty: the default browser)')
  .meta({ widget: 'app-picker' });

/** Picker options: installed browsers, by name. */
export async function browserOptions(ctx: ConnectorContext) {
  const apps = await need(ctx.platform.apps).list();
  return apps
    .filter((a) => a.browser)
    .slice(0, 200)
    .map(appOption);
}

/** Opens an http(s) `url` in `browser`, or in the default browser when unset. */
export async function openUrl(ctx: ConnectorContext, url: string, browser?: string) {
  if (!browser) return ctx.open(url);
  await need(ctx.platform.apps).openIn(browser, url);
}
