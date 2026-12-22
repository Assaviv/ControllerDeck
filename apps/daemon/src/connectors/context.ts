import type { FastifyBaseLogger } from 'fastify';
import { run as defaultRun, type Runner } from '../exec.js';
import { ConnectorError, type ConnectorContext } from './define.js';
import type { ShellApi } from '../dbus/shell.js';

export interface ContextDeps {
  log: FastifyBaseLogger;
  /** Override for tests; defaults to the guarded `exec.run`. */
  run?: Runner;
  /** Bound to the invoking socket by `server.ts`; absent → `prompt_unavailable`. */
  promptOnPhone?: ConnectorContext['promptOnPhone'];
  /** The GNOME extension client (`ShellClient` in production, a fake in tests). */
  shell?: ShellApi;
}

/** Builds the `ctx` handed to a connector's `run` and options providers. */
export function createContext(deps: ContextDeps): ConnectorContext {
  const run = deps.run ?? defaultRun;
  const log = deps.log;

  const exec: ConnectorContext['exec'] = async (cmd, args, opts = {}) => {
    // `input` is logged by length only: it may be a password typed via keys.type.
    log.info({ cmd, args, input: opts.input?.length, cwd: opts.cwd }, 'exec');
    return run(cmd, args, opts);
  };

  return {
    exec,
    log,
    shell: deps.shell,
    open: async (target) => {
      if (target.startsWith('-')) throw new Error('open: target must not start with "-"');
      // The app may inherit our output pipes: captured, this would last until the app is closed.
      await exec('gio', ['open', target], { ignoreOutput: true });
    },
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
