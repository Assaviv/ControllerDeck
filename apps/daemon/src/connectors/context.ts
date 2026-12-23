import type { FastifyBaseLogger } from 'fastify';
import { logged, run as defaultRun, type Runner } from '../exec.js';
import { need, type Platform } from '../platform/platform.js';
import { ConnectorError, type ConnectorContext } from './define.js';

export interface ContextDeps {
  log: FastifyBaseLogger;
  /** What this PC can do (07/01). */
  platform: Platform;
  /** Override for tests; defaults to the guarded `exec.run`. */
  run?: Runner;
  /** Bound to the invoking socket by `server.ts`; absent → `prompt_unavailable`. */
  promptOnPhone?: ConnectorContext['promptOnPhone'];
}

/** Builds the `ctx` handed to a connector's `run` and options providers. */
export function createContext(deps: ContextDeps): ConnectorContext {
  const { log, platform } = deps;
  const exec = logged(deps.run ?? defaultRun, log);

  return {
    exec,
    log,
    platform,
    open: async (target) => need(platform.launcher).open(target),
    notify: async (text) => need(platform.session).notify('ControllerDeck', text),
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
