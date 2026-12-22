import { z } from 'zod';
import { need } from '../../platform/platform.js';
import { defineConnector } from '../define.js';

/** A player's name on the PC, e.g. `spotify`, `firefox.instance_1_23`. */
const playerName = z
  .string()
  .max(128)
  .regex(/^[A-Za-z0-9][\w.-]*$/, 'Not a player name');

export const mediaControl = defineConnector({
  id: 'media.control',
  title: 'Media control',
  category: 'Media',
  icon: 'play',
  needs: ['media'],
  description: 'Play/pause, next, previous or stop the current media player.',
  params: z.strictObject({
    action: z.enum(['play-pause', 'next', 'previous', 'stop']).describe('Action'),
    player: playerName.optional().describe('Player (empty = the active one)'),
  }),
  options: {
    player: async (ctx) => {
      const players = await need(ctx.platform.media).players();
      return players
        .filter((s) => playerName.safeParse(s).success)
        .map((p) => ({ value: p, label: p }));
    },
  },
  run: async ({ action, player }, ctx) => {
    await need(ctx.platform.media).control(action, player);
  },
});
