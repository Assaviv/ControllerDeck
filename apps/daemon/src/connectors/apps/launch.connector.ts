import { z } from 'zod';
import { ConnectorError, defineConnector } from '../define.js';
import { DESKTOP_ID, desktopEntries } from './desktop-entries.js';

export const appsLaunch = defineConnector({
  id: 'apps.launch',
  title: 'Launch app',
  category: 'Apps',
  icon: 'app-window',
  description: 'Start an installed application.',
  params: z.strictObject({
    app: z
      .string()
      .max(255)
      .regex(DESKTOP_ID, 'Not a desktop id')
      .refine((id) => desktopEntries().has(id), 'Unknown app')
      .describe('App')
      .meta({ widget: 'app-picker' }),
  }),
  options: {
    app: async () =>
      desktopEntries()
        .list()
        .slice(0, 1000)
        .map((e) => ({
          value: e.id,
          label: e.name.slice(0, 200),
          ...(e.icon && e.icon.length <= 512 ? { icon: e.icon } : {}),
        })),
  },
  run: async ({ app }, ctx) => {
    // Re-check at run time: the app may have been uninstalled since the tile was saved.
    if (!desktopEntries().has(app)) throw new ConnectorError(`App not installed: ${app}`);
    // gtk-launch (GIO) starts the app in its own systemd scope and returns right away.
    // Captured output would keep this waiting until the app is closed (it inherits the pipes).
    await ctx.exec('gtk-launch', [app], { ignoreOutput: true });
  },
});
