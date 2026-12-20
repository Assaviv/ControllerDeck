import { execa } from 'execa';

/** The only options a caller may pass. There is deliberately no `shell`. */
export interface ExecOptions {
  /** Default 10s. */
  timeoutMs?: number;
  /** Written to stdin (e.g. text for `ydotool type --file -`), so it never shows in `ps`. */
  input?: string;
  cwd?: string;
  /** Extra variables merged over the daemon's environment. */
  env?: Record<string, string>;
  /**
   * Don't capture stdout/stderr (they go to /dev/null). Needed for tools that fork a
   * background child which keeps the output pipes open, e.g. `wl-copy`: with captured
   * output the call would never finish. `stdout` in the result is then ''.
   */
  ignoreOutput?: boolean;
}

export interface ExecResult {
  stdout: string;
  exitCode: number;
}

const ALLOWED = new Set(['timeoutMs', 'input', 'cwd', 'env', 'ignoreOutput']);

/**
 * The only way the daemon starts a process: an argv array, `shell: false`, a timeout.
 * Throws if a caller sneaks in any other option (`shell` above all), even through a cast.
 */
export async function run(
  file: string,
  args: readonly string[],
  opts: ExecOptions | number = {},
): Promise<ExecResult> {
  const o: ExecOptions = typeof opts === 'number' ? { timeoutMs: opts } : opts;
  for (const key of Object.keys(o)) {
    if (!ALLOWED.has(key)) throw new Error(`exec: option "${key}" is not allowed`);
  }
  if (typeof file !== 'string' || file.length === 0) throw new Error('exec: bad command');
  if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) {
    throw new Error('exec: args must be an array of strings');
  }
  const r = await execa(file, args, {
    shell: false,
    timeout: o.timeoutMs ?? 10_000,
    cwd: o.cwd,
    env: o.env,
    ...(o.input !== undefined ? { input: o.input } : { stdin: 'ignore' as const }),
    ...(o.ignoreOutput ? { stdout: 'ignore' as const, stderr: 'ignore' as const } : {}),
  });
  return { stdout: typeof r.stdout === 'string' ? r.stdout : '', exitCode: r.exitCode ?? 0 };
}

export type Runner = typeof run;
