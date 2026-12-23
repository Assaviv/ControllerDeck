import type { Exec } from '../../exec.js';
import type { Launcher } from '../platform.js';
import type { LinuxDeps } from './index.js';
import { execTool } from './tools.js';

/** The first systemd that knows `ExitType=cgroup`. */
const EXIT_TYPE_SINCE = 250;

export interface LinuxLauncher extends Launcher {
  /** Reads the version of systemd, once. The first start does it otherwise. */
  prepare(): Promise<void>;
}

export function createLauncher(deps: LinuxDeps): LinuxLauncher {
  let version: Promise<number> | undefined;
  /** Infinity when it can't be read: a new systemd is far more likely. */
  const systemdVersion = () =>
    (version ??= deps.run('systemd-run', ['--version']).then(
      (r) => Number(/^systemd (\d+)/.exec(r?.stdout ?? '')?.[1] ?? Infinity),
      () => Infinity,
    ));

  return {
    prepare: async () => void (await systemdVersion()),
    open: async (target) => {
      if (target.startsWith('-')) throw new Error('open: target must not start with "-"');
      // The app may inherit our output pipes: captured, this would last until the app is closed.
      await execTool(deps, 'gio', ['open', target], { ignoreOutput: true });
    },
    /**
     * Starts a long-lived GUI process (terminal, editor) outside the daemon.
     *
     * `exec` waits for the process and kills it after 10s; a terminal that becomes the
     * primary GApplication instance would block that long and then die. It would also live
     * in the daemon's cgroup, so restarting the systemd unit would close it. `systemd-run
     * --user` starts it as its own transient unit and returns at once. `file` must be absolute.
     *
     * `ExitType=cgroup`: `code` hands over to a background process and exits. By default systemd
     * then kills what is left of the unit, often before that process has opened anything.
     *
     * systemd before 250 has no such setting. A scope lasts as long as any process in it, but
     * systemd-run becomes the program then, as our child, so nothing may wait for it.
     */
    start: async (file, args, { cwd } = {}) => {
      if ((await systemdVersion()) < EXIT_TYPE_SINCE) {
        const scope = ['--user', '--scope', '--collect', '--quiet', '--', file, ...args];
        deps.log.info({ cmd: 'systemd-run', args: scope, cwd }, 'exec');
        const exec: Exec = async (cmd, argv) => {
          await deps.launch(cmd, argv, { cwd });
          return { stdout: '', exitCode: 0 };
        };
        await execTool({ exec }, 'systemd-run', scope);
        return;
      }
      await execTool(deps, 'systemd-run', [
        ...['--user', '--collect', '--quiet', '--property=ExitType=cgroup'],
        ...(cwd ? [`--working-directory=${cwd}`] : []),
        // systemd puts variables in the arguments of a service (not of a scope); `$$` is one `$`.
        ...['--', file, ...args.map((a) => a.replaceAll('$', () => '$$'))],
      ]);
    },
  };
}
