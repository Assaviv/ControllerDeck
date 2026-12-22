import { ConnectorError } from '../../connectors/define.js';
import type { Media } from '../platform.js';
import type { LinuxDeps } from './index.js';
import { mediaProvider } from './now-playing.js';
import { positionProvider } from './position.js';
import { execTool } from './tools.js';

export function createMedia(deps: LinuxDeps): Media {
  // Not logged per call: a drag sends dozens.
  const quiet = { exec: deps.run };
  return {
    players: async () => {
      const { stdout } = await execTool(deps, 'playerctl', ['-l'], { timeoutMs: 2000 });
      return [...new Set(stdout.split('\n').map((s) => s.trim()))];
    },
    control: async (action, player) => {
      await execTool(deps, 'playerctl', [...(player ? ['-p', player] : []), action]);
    },
    // MPRIS positions are absolute seconds: scale by the current track's length.
    seek: async (fraction) => {
      let lengthUs: number;
      try {
        const { stdout } = await execTool(quiet, 'playerctl', ['metadata', 'mpris:length'], {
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
      const sec = (fraction * lengthUs) / 1e6;
      await execTool(quiet, 'playerctl', ['position', sec.toFixed(2)], { timeoutMs: 2000 });
    },
    nowPlaying: mediaProvider({ follow: deps.follow, log: deps.log }),
    position: positionProvider(deps.run),
  };
}
