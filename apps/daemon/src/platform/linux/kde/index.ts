import type { Apps } from '../../platform.js';
import { desktopEntries } from '../desktop-entries.js';
import type { Desktop, LinuxDeps, OnWindow } from '../index.js';
import { KWinClient, type KWinOptions } from './kwin.js';
import { createKdeWindows, toWindowInfo } from './windows.js';

/** KDE Plasma 6 (07/03). Connects to nothing before `start`. */
export function createKde(
  deps: LinuxDeps,
  log: LinuxDeps['log'],
  onWindow: OnWindow,
  apps: Pick<Apps, 'launch'>,
  kwinOptions: Partial<KWinOptions> = {},
): Desktop {
  const index = () => desktopEntries(deps.desktop);
  const kwin = new KWinClient({
    log,
    onWindow: (available, raw) => onWindow(available, toWindowInfo(raw, index()) ?? null),
    ...kwinOptions,
  });
  return {
    windows: createKdeWindows({ kwin, index, launch: (id) => apps.launch(id), log }),
    start: () => kwin.start(),
    close: () => kwin.stop(),
  };
}
