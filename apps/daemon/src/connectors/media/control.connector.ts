import { z } from 'zod';
import { defineConnector } from '../define.js';
import { execTool } from '../../platform/linux/tools.js';

/** MPRIS bus names as `playerctl -l` prints them, e.g. `spotify`, `firefox.instance_1_23`. */
const playerName = z
  .string()
  .max(128)
  .regex(/^[A-Za-z0-9][\w.-]*$/, 'Not a player name');

export const mediaControl = defineConnector({
  id: 'media.control',
  title: 'Media control',
  category: 'Media',
  icon: 'play',
  description: 'Play/pause, next, previous or stop the current media player (playerctl).',
  params: z.strictObject({
    action: z.enum(['play-pause', 'next', 'previous', 'stop']).describe('Action'),
    player: playerName.optional().describe('Player (empty = the active one)'),
  }),
  options: {
    player: async (ctx) => {
      const { stdout } = await execTool(ctx, 'playerctl', ['-l'], { timeoutMs: 2000 });
      return [...new Set(stdout.split('\n').map((s) => s.trim()))]
        .filter((s) => playerName.safeParse(s).success)
        .map((p) => ({ value: p, label: p }));
    },
  },
  run: async ({ action, player }, ctx) => {
    await execTool(ctx, 'playerctl', [...(player ? ['-p', player] : []), action]);
  },
});
