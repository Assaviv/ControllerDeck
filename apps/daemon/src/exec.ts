import { execa } from 'execa';

/**
 * The only way the daemon starts a process: an argv array, never a shell string.
 * execa's default is `shell: false`; we never pass a `shell` option.
 */
export async function run(file: string, args: readonly string[], timeoutMs = 10_000) {
  return execa(file, args, { timeout: timeoutMs, stdin: 'ignore' });
}

export type Runner = typeof run;
