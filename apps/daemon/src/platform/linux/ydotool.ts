import { statSync } from 'node:fs';
import { join } from 'node:path';
import { ConnectorError } from '../../connectors/define.js';
import { MAX_TYPE_LENGTH, type Keys, type Part } from '../platform.js';
import type { Exec } from '../../exec.js';
import { comboArgs, parseCombo } from './keymap.js';
import { ydotoolTooOld } from './ydotool-version.js';

/**
 * Key presses, typing and the scroll slider's wheel through `ydotool`, with `YDOTOOL_SOCKET`
 * set.
 */

export const NOT_RUNNING = 'ydotoold not running';
export const NOT_INSTALLED = 'ydotool not installed';
export const TOO_OLD = 'ydotool is too old (needs 1.x)';

/** `$YDOTOOL_SOCKET`, else `$XDG_RUNTIME_DIR/.ydotool_socket` (what our ydotoold unit uses). */
export function ydotoolSocket(env: NodeJS.ProcessEnv = process.env): string {
  if (env.YDOTOOL_SOCKET) return env.YDOTOOL_SOCKET;
  const runtime = env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 1000}`;
  return join(runtime, '.ydotool_socket');
}

/** ydotoold is there: its socket exists. */
export function ydotooldRunning(socket = ydotoolSocket()): boolean {
  try {
    return statSync(socket).isSocket();
  } catch {
    return false; // missing
  }
}

/**
 * Runs `ydotool <args>` after the health check.
 */
export async function runYdotool(
  { exec }: { exec: Exec },
  args: readonly string[],
  opts: { input?: string; timeoutMs?: number } = {},
): Promise<void> {
  const socket = ydotoolSocket();
  if (!ydotooldRunning(socket)) throw new ConnectorError(NOT_RUNNING);
  try {
    await exec('ydotool', args, { ...opts, env: { YDOTOOL_SOCKET: socket } });
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') throw new ConnectorError(NOT_INSTALLED);
    throw err;
  }
}

/** Presses a combo like `Ctrl+Shift+T` (or pre-parsed codes). Throws ConnectorError if invalid. */
export async function sendCombo(deps: { exec: Exec }, combo: string | readonly number[]) {
  let codes: readonly number[];
  if (typeof combo === 'string') {
    const parsed = parseCombo(combo);
    if (!parsed.ok) throw new ConnectorError(parsed.error);
    codes = parsed.codes;
  } else {
    codes = combo;
  }
  await runYdotool(deps, ['key', ...comboArgs(codes)]);
}

/** Types text into the focused window. The text goes on stdin, never in argv. US layout. */
export async function typeText(deps: { exec: Exec }, text: string) {
  if (text.length === 0) return;
  if (text.length > MAX_TYPE_LENGTH) throw new ConnectorError(`Text over ${MAX_TYPE_LENGTH} chars`);
  // ydotool's default delays are ~24ms per char; leave headroom for long text.
  const timeoutMs = Math.max(10_000, 5_000 + text.length * 40);
  await runYdotool(deps, ['type', '--file', '-'], { input: text, timeoutMs });
}

/** Why `path` (`undefined`: not installed) can't be used, for the pointer as well as the keys. */
export function ydotoolProblem(path: string | undefined): string | undefined {
  // First, because its ydotoold listens somewhere else and would only look stopped.
  if (path && ydotoolTooOld(path)) return TOO_OLD;
  if (ydotooldRunning()) return undefined;
  return path ? NOT_RUNNING : NOT_INSTALLED;
}

/** The `keys` part: there while ydotoold runs and `ydotool` is installed (at `path`). */
export function keysPart(deps: { exec: Exec }, path: string | undefined): Part<Keys> {
  const problem = ydotoolProblem(path) ?? (path ? undefined : NOT_INSTALLED);
  if (problem) return { ok: false, reason: problem };
  return {
    ok: true,
    api: { combo: (c) => sendCombo(deps, c), type: (text) => typeText(deps, text) },
  };
}
