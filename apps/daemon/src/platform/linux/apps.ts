import { ConnectorError } from '../../connectors/define.js';
import type { Apps } from '../platform.js';
import { appNameFor } from './app-name.js';
import { DESKTOP_ID, desktopEntries } from './desktop-entries.js';
import type { LinuxDeps } from './index.js';

/** Apps by desktop id. An id comes from a layout, maybe from another PC, so it is checked here. */
export function createApps({ exec, desktop }: LinuxDeps): Apps {
  const installed = () => desktopEntries(desktop);
  return {
    list: async () =>
      installed()
        .list()
        .filter((e) => DESKTOP_ID.test(e.id))
        .map(({ id, name, icon, browser }) => ({ id, name, icon, browser })),
    launch: async (id) => {
      if (!DESKTOP_ID.test(id) || !installed().has(id)) {
        throw new ConnectorError('App not installed on this PC');
      }
      // gtk-launch (GIO) starts the app in its own systemd scope and returns right away.
      // Captured output would keep this waiting until the app is closed (it inherits the pipes).
      await exec('gtk-launch', [id], { ignoreOutput: true });
    },
    openIn: async (id, url) => {
      if (!DESKTOP_ID.test(id) || installed().get(id)?.browser !== true) {
        throw new ConnectorError('Browser not installed on this PC');
      }
      // gtk-launch passes the URL to the app's Exec line (%u), like the desktop does.
      await exec('gtk-launch', [id, url], { ignoreOutput: true });
    },
    nameFor: (w) => appNameFor(w, installed()),
  };
}
