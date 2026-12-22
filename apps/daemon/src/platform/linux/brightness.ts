import { ConnectorError } from '../../connectors/define.js';
import { run as defaultRun, type Exec, type Runner } from '../../exec.js';
import { pollProvider, SKIP, STOP } from '../../status/poll.js';
import type { Brightness } from '../platform.js';
import type { LinuxDeps } from './index.js';
import { execTool } from './tools.js';

/** `brightnessctl -m` on the backlight class only: without `-c` it falls back to LEDs. */
export const BRIGHTNESS_INFO_ARGS = ['-m', '-c', 'backlight', 'info'] as const;

/** Parses `brightnessctl -m info`: `intel_backlight,backlight,400,40%,1000`. */
export function parseBrightness(stdout: string): { percent: number } | null {
  const f = stdout.split('\n')[0]?.split(',') ?? [];
  const cur = Number(f[2]);
  const max = Number(f[4]);
  if (f.length < 5 || !Number.isFinite(cur) || !Number.isFinite(max) || max <= 0) return null;
  return { percent: Math.max(0, Math.min(100, Math.round((cur / max) * 100))) };
}

const isEnoent = (err: unknown) => (err as { code?: unknown } | null)?.code === 'ENOENT';

/**
 * `system.brightness` (05/04): `brightnessctl` every 2s while subscribed. No backlight (a
 * desktop monitor) or no brightnessctl → null, so a slider can say so; a missing binary is
 * not polled again.
 */
export function brightnessProvider(run: Runner = defaultRun, intervalMs = 2000) {
  return pollProvider({
    matches: (k) => k === 'system.brightness',
    intervalMs,
    makeRead: () => {
      let missing = false;
      return async () => {
        if (missing) return STOP;
        try {
          const { stdout } = await run('brightnessctl', BRIGHTNESS_INFO_ARGS, 2000);
          return parseBrightness(stdout) ?? SKIP;
        } catch (err) {
          if (isEnoent(err)) missing = true;
          // Non-zero exit: no backlight device.
          return null;
        }
      };
    },
  });
}

async function set(exec: Exec, args: readonly string[]): Promise<void> {
  try {
    await execTool({ exec }, 'brightnessctl', args);
  } catch (err) {
    if (err instanceof ConnectorError) throw err;
    // Non-zero exit: no backlight device (desktop monitor) or no permission.
    throw new ConnectorError('brightness is not supported on this display');
  }
}

export function createBrightness({ exec, run }: LinuxDeps): Brightness {
  return {
    change: (mode, percent) =>
      set(exec, [
        '-q',
        'set',
        mode === 'set' ? `${percent}%` : `${percent}%${mode === 'up' ? '+' : '-'}`,
      ]),
    // Not logged per call: a drag sends dozens.
    setLevel: (percent) => set(run, ['-q', '-c', 'backlight', 'set', `${percent}%`]),
    level: brightnessProvider(run),
  };
}
