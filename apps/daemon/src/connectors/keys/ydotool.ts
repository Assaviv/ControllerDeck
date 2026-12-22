import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ConnectorError, type ConnectorContext } from '../define.js';
import { comboArgs, parseCombo } from './keymap.js';

/**
 * Shared ydotool helpers for keys.*, the clipboard connector and the 05/05 trackpad.
 * Everything goes through `ctx.exec` (argv, shell:false) with `YDOTOOL_SOCKET` set.
 */

export const NOT_RUNNING = 'ydotoold not running';
export const NOT_INSTALLED = 'ydotool not installed';
export const MAX_TYPE_LENGTH = 2000;

/** `$YDOTOOL_SOCKET`, else `$XDG_RUNTIME_DIR/.ydotool_socket` (what our ydotoold unit uses). */
export function ydotoolSocket(env: NodeJS.ProcessEnv = process.env): string {
  if (env.YDOTOOL_SOCKET) return env.YDOTOOL_SOCKET;
  const runtime = env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 1000}`;
  return join(runtime, '.ydotool_socket');
}

/** Throws `ConnectorError('ydotoold not running')` unless the socket exists. */
export async function assertYdotoold(socket = ydotoolSocket()): Promise<void> {
  try {
    if ((await stat(socket)).isSocket()) return;
  } catch {
    // missing → fall through
  }
  throw new ConnectorError(NOT_RUNNING);
}

/**
 * Runs `ydotool <args>` after the health check. Use for anything not covered below
 * (e.g. the trackpad: `['mousemove', '-x', '10', '-y', '0']`, `['click', '0xC0']`).
 */
export async function runYdotool(
  ctx: Pick<ConnectorContext, 'exec'>,
  args: readonly string[],
  opts: { input?: string; timeoutMs?: number } = {},
): Promise<void> {
  const socket = ydotoolSocket();
  await assertYdotoold(socket);
  try {
    await ctx.exec('ydotool', args, { ...opts, env: { YDOTOOL_SOCKET: socket } });
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') throw new ConnectorError(NOT_INSTALLED);
    throw err;
  }
}

/** Presses a combo like `Ctrl+Shift+T` (or pre-parsed codes). Throws ConnectorError if invalid. */
export async function sendCombo(ctx: ConnectorContext, combo: string | readonly number[]) {
  let codes: readonly number[];
  if (typeof combo === 'string') {
    const parsed = parseCombo(combo);
    if (!parsed.ok) throw new ConnectorError(parsed.error);
    codes = parsed.codes;
  } else {
    codes = combo;
  }
  await runYdotool(ctx, ['key', ...comboArgs(codes)]);
}

/** Types text into the focused window. The text goes on stdin, never in argv. US layout. */
export async function typeText(ctx: ConnectorContext, text: string) {
  if (text.length === 0) return;
  if (text.length > MAX_TYPE_LENGTH) throw new ConnectorError(`Text over ${MAX_TYPE_LENGTH} chars`);
  // ydotool's default delays are ~24ms per char; leave headroom for long text.
  const timeoutMs = Math.max(10_000, 5_000 + text.length * 40);
  await runYdotool(ctx, ['type', '--file', '-'], { input: text, timeoutMs });
}
