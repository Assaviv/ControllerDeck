import type { Launcher } from '../platform.js';
import type { LinuxDeps } from './index.js';
import { execTool } from './tools.js';

export function createLauncher(deps: LinuxDeps): Launcher {
  return {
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
     */
    start: async (file, args) => {
      await execTool(deps, 'systemd-run', [
        ...['--user', '--collect', '--quiet', '--property=ExitType=cgroup'],
        ...['--', file, ...args],
      ]);
    },
  };
}
