import type { ConnectorContext } from '../define.js';

/**
 * Starts a long-lived GUI process (terminal, editor) outside the daemon.
 *
 * `ctx.exec` waits for the process and kills it after 10s; a terminal that becomes the
 * primary GApplication instance would block that long and then die. It would also live
 * in the daemon's cgroup, so restarting the systemd unit would close it. `systemd-run
 * --user` starts it as its own transient unit and returns at once. `cmd` must be absolute.
 */
export async function launchDetached(
  ctx: ConnectorContext,
  cmd: string,
  args: readonly string[],
): Promise<void> {
  await ctx.exec('systemd-run', ['--user', '--collect', '--quiet', '--', cmd, ...args]);
}
