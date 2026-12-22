import type { FastifyBaseLogger } from 'fastify';
import { logged, run as defaultRun, type Runner } from '../exec.js';
import { need, type Platform } from '../platform/platform.js';
import { ConnectorError, type ConnectorContext } from './define.js';
import type { ShellApi } from '../dbus/shell.js';

export interface ContextDeps {
  log: FastifyBaseLogger;
  /** What this PC can do (07/01). */
  platform: Platform;
  /** Override for tests; defaults to the guarded `exec.run`. */
  run?: Runner;
  /** Bound to the invoking socket by `server.ts`; absent → `prompt_unavailable`. */
  promptOnPhone?: ConnectorContext['promptOnPhone'];
  /** The GNOME extension client (`ShellClient` in production, a fake in tests). */
  shell?: ShellApi;
}

/** Builds the `ctx` handed to a connector's `run` and options providers. */
export function createContext(deps: ContextDeps): ConnectorContext {
  const { log, platform } = deps;
  const exec = logged(deps.run ?? defaultRun, log);

  return {
    exec,
    log,
    platform,
    shell: deps.shell,
    open: async (target) => need(platform.launcher).open(target),
    notify: async (text) => {
      await exec('notify-send', ['-a', 'ControllerDeck', 'ControllerDeck', text]);
    },
    promptOnPhone:
      deps.promptOnPhone ??
      (async () => {
        throw new ConnectorError('prompt_unavailable');
      }),
    runStep: async () => {
      throw new Error('steps_unavailable');
    },
  };
}
