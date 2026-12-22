import type { FastifyBaseLogger } from 'fastify';
import { logged, run as defaultRun, type Exec, type Runner } from '../../exec.js';
import type { Part, Platform, Terminal } from '../platform.js';
import { createApps } from './apps.js';
import { createClipboard } from './clipboard.js';
import { createLauncher } from './launcher.js';
import { createSession } from './session.js';
import { createTerminal, resolveTerminal } from './terminal.js';
import { findOnPath, userBinDirs } from './which.js';
import { keysPart } from './ydotool.js';

export interface LinuxOptions {
  log: Pick<FastifyBaseLogger, 'info' | 'warn'>;
  desktop?: string;
  // The rest is for tests, so that nothing touches the real desktop.
  run?: Runner;
  /** Finds a program on `PATH`, then in `extraDirs`. */
  find?: (name: string, extraDirs?: readonly string[]) => string | undefined;
}

/** What the parts are built from. */
export interface LinuxDeps {
  /** Starts a tool and logs it. */
  exec: Exec;
  /** The same without a log line: for codes, and for what runs many times a second. */
  run: Runner;
  log: LinuxOptions['log'];
}

export function createLinuxPlatform(opts: LinuxOptions): Platform {
  const { log } = opts;
  const run = opts.run ?? defaultRun;
  const find = opts.find ?? ((name, dirs) => findOnPath(name, process.env.PATH, dirs));
  const deps: LinuxDeps = { exec: logged(run, log), run, log };

  /** There while `tool` is on `PATH`, which is looked up on every use. */
  const withTool = <T>(tool: string, api: T): Part<T> =>
    find(tool) ? { ok: true, api } : { ok: false, reason: `${tool} is not installed` };

  const apps = createApps(deps);
  const launcher = createLauncher(deps);
  const clipboard = createClipboard(deps);

  return {
    id: 'linux',
    desktop: opts.desktop,
    paths: {
      findProgram: (name) => find(name, userBinDirs()),
    },
    get apps() {
      return withTool('gtk-launch', apps);
    },
    launcher: { ok: true, api: launcher },
    get terminal(): Part<Terminal> {
      const term = resolveTerminal((name) => find(name));
      return term
        ? { ok: true, api: createTerminal(launcher, term) }
        : { ok: false, reason: 'No terminal found (install ptyxis or gnome-terminal)' };
    },
    get keys() {
      return keysPart(deps, find('ydotool') !== undefined);
    },
    get clipboard() {
      return find('wl-copy') ? withTool('wl-paste', clipboard) : withTool('wl-copy', clipboard);
    },
    session: { ok: true, api: createSession(deps) },
  };
}
