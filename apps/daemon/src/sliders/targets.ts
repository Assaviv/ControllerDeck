import { ConnectorError } from '../connectors/define.js';
import { execTool } from '../platform/linux/tools.js';
import type { Runner } from '../exec.js';

// Absolute setters for the slider targets (05/04). Each takes 0..1 and runs one or two
// short commands (argv only, through `exec.run`). Not logged per call: a drag sends dozens.

export type AbsoluteTarget = 'volume' | 'brightness' | 'seek';
export type Setter = (value: number) => Promise<void>;

const pct = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 100);

export function absoluteSetters(run: Runner): Record<AbsoluteTarget, Setter> {
  const ctx = { exec: run };
  return {
    // value 1 = 100%; `-l 1.0` keeps wpctl from ever boosting past it.
    volume: async (v) => {
      await execTool(ctx, 'wpctl', [
        'set-volume',
        '-l',
        '1.0',
        '@DEFAULT_AUDIO_SINK@',
        `${pct(v)}%`,
      ]);
    },
    // Never 0%: on many laptops that switches the backlight off and the screen goes black.
    brightness: async (v) => {
      try {
        await execTool(ctx, 'brightnessctl', [
          '-q',
          '-c',
          'backlight',
          'set',
          `${Math.max(1, pct(v))}%`,
        ]);
      } catch (err) {
        if (err instanceof ConnectorError) throw err;
        throw new ConnectorError('brightness is not supported on this display');
      }
    },
    // MPRIS positions are absolute seconds: scale by the current track's length.
    seek: async (v) => {
      let lengthUs: number;
      try {
        const { stdout } = await execTool(ctx, 'playerctl', ['metadata', 'mpris:length'], {
          timeoutMs: 2000,
        });
        lengthUs = Number(stdout.trim());
      } catch (err) {
        if (err instanceof ConnectorError) throw err;
        throw new ConnectorError('nothing is playing');
      }
      if (!Number.isFinite(lengthUs) || lengthUs <= 0) {
        throw new ConnectorError('this track has no length to seek in');
      }
      const sec = (Math.max(0, Math.min(1, v)) * lengthUs) / 1e6;
      await execTool(ctx, 'playerctl', ['position', sec.toFixed(2)], { timeoutMs: 2000 });
    },
  };
}
