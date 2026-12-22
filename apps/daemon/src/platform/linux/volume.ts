import { run as defaultRun, type Runner } from '../../exec.js';

export interface Volume {
  /** 0–150 (wpctl allows boosting over 100%). */
  percent: number;
  muted: boolean;
}

/** Parses `wpctl get-volume` output, e.g. `Volume: 0.54` or `Volume: 0.30 [MUTED]`. */
export function parseVolume(stdout: string): Volume | null {
  const m = /^Volume:\s*(\d+(?:\.\d+)?)(.*)$/m.exec(stdout);
  if (!m) return null;
  return { percent: Math.round(Number(m[1]) * 100), muted: /\[MUTED\]/.test(m[2] ?? '') };
}

/** Reads the default sink (or source) volume. Returns null if wpctl fails or prints junk. */
export async function getVolume(
  target: '@DEFAULT_AUDIO_SINK@' | '@DEFAULT_AUDIO_SOURCE@' = '@DEFAULT_AUDIO_SINK@',
  run: Runner = defaultRun,
): Promise<Volume | null> {
  try {
    const { stdout } = await run('wpctl', ['get-volume', target], 2000);
    return parseVolume(stdout);
  } catch {
    return null;
  }
}
