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

/** A long-running child whose stdout is read as a stream (e.g. `playerctl --follow`). */
export interface FollowProcess {
  stdout: NodeJS.ReadableStream;
  /** Settles when the process exits for any reason; `code` is 'ENOENT' when it isn't installed. */
  exited: Promise<{ code?: string }>;
  kill(): void;
}

/**
 * `run` for processes that never finish on their own: same argv-only, `shell: false` rule,
 * no timeout (the caller kills it), stderr dropped, exit reported instead of thrown.
 */
export function follow(file: string, args: readonly string[]): FollowProcess {
  if (typeof file !== 'string' || file.length === 0) throw new Error('exec: bad command');
  if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) {
    throw new Error('exec: args must be an array of strings');
  }
  const child = execa(file, args, {
    shell: false,
    buffer: false,
    reject: false,
    stdin: 'ignore',
    stderr: 'ignore',
  });
  return {
    stdout: child.stdout,
    exited: child.then((r) => ({ code: 'code' in r ? (r.code as string | undefined) : undefined })),
    kill: () => child.kill(),
  };
}

export type Follower = typeof follow;

/** A long-running child fed through stdin (the ydotoold datagram helper, 05/05). */
export interface PipeProcess {
  /** Writes to the child's stdin; false once it has exited (the bytes are dropped). */
  write(data: Uint8Array): boolean;
  /** Settles when the process exits for any reason; `code` is 'ENOENT' when it isn't installed. */
  exited: Promise<{ code?: string; exitCode?: number }>;
  kill(): void;
}

/**
 * `follow`'s mirror image: same argv-only, `shell: false` rule, no timeout (the caller kills
 * it), stdout and stderr dropped, stdin is a pipe the caller writes to.
 */
export function pipe(file: string, args: readonly string[]): PipeProcess {
  if (typeof file !== 'string' || file.length === 0) throw new Error('exec: bad command');
  if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) {
    throw new Error('exec: args must be an array of strings');
  }
  const child = execa(file, args, {
    shell: false,
    buffer: false,
    reject: false,
    stdin: 'pipe',
    stdout: 'ignore',
    stderr: 'ignore',
  });
  let alive = true;
  // EPIPE after the child died: reported through `exited`, never thrown.
  child.stdin.on('error', () => (alive = false));
  const exited = child.then((r) => {
    alive = false;
    return {
      code: 'code' in r ? (r.code as string | undefined) : undefined,
      exitCode: r.exitCode,
    };
  });
  return {
    write: (data) => {
      if (!alive) return false;
      child.stdin.write(data);
      return true;
    },
    exited,
    kill: () => {
      alive = false;
      child.kill();
    },
  };
}

export type Piper = typeof pipe;
