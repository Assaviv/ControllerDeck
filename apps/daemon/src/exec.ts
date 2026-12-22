import { setTimeout as sleep } from 'node:timers/promises';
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

export type Exec = (
  cmd: string,
  args: readonly string[],
  opts?: ExecOptions,
) => Promise<ExecResult>;

/** `run` that logs what it starts. */
export function logged(run: Runner, log: { info(obj: object, msg: string): void }): Exec {
  return async (cmd, args, opts = {}) => {
    // `input` is logged by length only: it may be a password typed via keys.type.
    log.info({ cmd, args, input: opts.input?.length, cwd: opts.cwd }, 'exec');
    return run(cmd, args, opts);
  };
}

/** How long `launch` watches for a start that fails. */
const LAUNCH_SETTLE_MS = 500;

/**
 * Starts a program that goes on after this process has ended, for tools that stay in the
 * foreground. Same argv-only, `shell: false` rule. Settles when it exits, or after a moment if it
 * is still running then; rejects if it couldn't start or exited with an error by that time.
 */
export async function launch(
  file: string,
  args: readonly string[],
  opts: { cwd?: string } = {},
): Promise<void> {
  if (typeof file !== 'string' || file.length === 0) throw new Error('exec: bad command');
  if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) {
    throw new Error('exec: args must be an array of strings');
  }
  const child = execa(file, args, {
    shell: false,
    cwd: opts.cwd,
    reject: false,
    stdio: 'ignore', // a pipe to us would break when we end
    cleanup: false,
    detached: true, // its own process group: Ctrl+C in the daemon's terminal isn't for it
  });
  const r = await Promise.race([child, sleep(LAUNCH_SETTLE_MS)]);
  if (r?.failed) throw r;
}

export type Launch = typeof launch;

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

export interface CaptureOptions {
  cwd: string;
  /** The child's whole environment; nothing is added to it. */
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  /** More output than this ends the process. */
  maxChars: number;
  /** Ends the process early (the daemon is shutting down). */
  signal: AbortSignal;
}

/**
 * `run` for a program that can start children of its own: they are gone too when this settles.
 * Never rejects. `ended` says why the program was stopped; a non-zero exit code is not a reason,
 * its output still counts.
 */
export async function capture(
  file: string,
  args: readonly string[],
  o: CaptureOptions,
): Promise<{ stdout: string; ended?: 'timeout' | 'aborted' | 'output' | 'not started' }> {
  if (o.signal.aborted) return { stdout: '', ended: 'aborted' };
  const child = execa(file, args, {
    shell: false,
    reject: false,
    cwd: o.cwd,
    env: o.env,
    extendEnv: false,
    stdin: 'ignore',
    stderr: 'ignore',
    timeout: o.timeoutMs,
    cancelSignal: o.signal,
    maxBuffer: o.maxChars,
    killDescendants: true,
    forceKillAfterDelay: 2000,
  });
  const r = await child;
  // Children that outlived it.
  child.kill('SIGKILL');
  const ended = r.timedOut
    ? 'timeout'
    : r.isCanceled
      ? 'aborted'
      : r.isMaxBuffer
        ? 'output'
        : child.pid === undefined
          ? 'not started'
          : undefined;
  return { stdout: typeof r.stdout === 'string' ? r.stdout : '', ...(ended ? { ended } : {}) };
}

/** A long-running child fed through stdin (the ydotoold and Bluetooth helpers, 05/05, 06/02). */
export interface PipeProcess {
  /** Writes to the child's stdin; false once it has exited (the bytes are dropped). */
  write(data: Uint8Array): boolean;
  /** Closes the child's stdin, after what was written. */
  end(): void;
  /** Settles when the process exits for any reason; `code` is 'ENOENT' when it isn't installed. */
  exited: Promise<{ code?: string; exitCode?: number }>;
  kill(): void;
}

/**
 * `follow`'s mirror image: same argv-only, `shell: false` rule, no timeout (the caller kills
 * it), stderr dropped, stdin is a pipe the caller writes to. stdout is dropped too, unless
 * `onOutput` is given to read it.
 */
export function pipe(
  file: string,
  args: readonly string[],
  onOutput?: (chunk: Buffer) => void,
): PipeProcess {
  if (typeof file !== 'string' || file.length === 0) throw new Error('exec: bad command');
  if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) {
    throw new Error('exec: args must be an array of strings');
  }
  const child = execa(file, args, {
    shell: false,
    buffer: false,
    reject: false,
    stdin: 'pipe',
    stdout: onOutput ? 'pipe' : 'ignore',
    stderr: 'ignore',
  });
  if (onOutput) child.stdout?.on('data', onOutput);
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
    end: () => {
      alive = false;
      child.stdin.end();
    },
    exited,
    kill: () => {
      alive = false;
      child.kill();
    },
  };
}

export type Piper = typeof pipe;
