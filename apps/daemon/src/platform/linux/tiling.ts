import type { LockerName, WindowInfo } from '@controllerdeck/protocol';
import type { Apps } from '../platform.js';
import {
  CompositorClient,
  createCompositorWindows,
  toWindowInfo,
  type Compositor,
} from './compositor.js';
import { createCompositorSession } from './compositor-session.js';
import { desktopEntries } from './desktop-entries.js';
import type { Desktop, LinuxDeps, OnWindow } from './index.js';

export interface TilingOptions {
  find: (name: string) => string | undefined;
  preferredLocker?: () => LockerName | undefined;
}

/** Sway or Hyprland (07/04). Connects to nothing before `start`. */
export function createTiling(
  desktop: Compositor,
  deps: LinuxDeps,
  log: LinuxDeps['log'],
  onWindow: OnWindow,
  apps: Pick<Apps, 'launch'>,
  opts: TilingOptions,
): Desktop {
  const index = () => desktopEntries(deps.desktop);
  const client = new CompositorClient(desktop, (raw) => toWindowInfo(raw, index()), onWindow, log);
  return {
    windows: createCompositorWindows({
      desktop,
      client,
      index,
      launch: (id) => apps.launch(id),
      log,
    }),
    session: createCompositorSession({
      ...deps,
      ...opts,
      locked: desktop.locked && (async () => !!client.socket && desktop.locked!(client.socket)),
    }),
    start: () => client.start(),
    close: () => client.stop(),
  };
}

/**
 * For when nothing says which desktop runs: a user service can start before the desktop has set
 * its variables. All of `desktops` are waited for, and the one that answers counts. The first one
 * says what is missing until then.
 */
export function firstToAnswer(
  onWindow: OnWindow,
  desktops: readonly ((onWindow: OnWindow) => Desktop)[],
): Desktop {
  let current = 0;
  let found = false;
  const all = desktops.map((create, i) =>
    create((available: boolean, window: WindowInfo | null) => {
      if (found && i !== current) return;
      if (available) current = i;
      found = available;
      onWindow(available, window);
    }),
  );
  return {
    windows: () => all[current]!.windows(),
    get session() {
      return all[current]!.session;
    },
    start: async () => void (await Promise.all(all.map((d) => d.start()))),
    close: async () => void (await Promise.all(all.map((d) => d.close()))),
  };
}
