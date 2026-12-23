import type { Audio } from '../platform.js';
import type { LinuxDeps } from './index.js';
import { execTool } from './tools.js';
import { volumeProvider } from './volume-status.js';

const SINK = '@DEFAULT_AUDIO_SINK@';

export function createAudio(deps: LinuxDeps): Audio {
  return {
    toggleMute: async () => {
      await execTool(deps, 'wpctl', ['set-mute', SINK, 'toggle']);
    },
    toggleMicMute: async () => {
      await execTool(deps, 'wpctl', ['set-mute', '@DEFAULT_AUDIO_SOURCE@', 'toggle']);
    },
    changeVolume: async (mode, percent) => {
      const amount = mode === 'set' ? `${percent}%` : `${percent}%${mode === 'up' ? '+' : '-'}`;
      // -l 1.0 caps "up" at 100% so repeated taps never boost past it.
      await execTool(deps, 'wpctl', ['set-volume', '-l', '1.0', SINK, amount]);
    },
    // Not logged per call: a drag sends dozens.
    setVolume: async (percent) => {
      const args = ['set-volume', '-l', '1.0', SINK, `${percent}%`];
      await execTool({ exec: deps.run }, 'wpctl', args);
    },
    volume: volumeProvider(deps.run, deps.log),
  };
}
