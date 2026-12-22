import { z } from 'zod';
import { defineConnector } from '../define.js';
import { execTool } from '../../platform/linux/tools.js';

const SINK = '@DEFAULT_AUDIO_SINK@';

export const audioVolume = defineConnector({
  id: 'audio.volume',
  title: 'Volume',
  category: 'Media',
  icon: 'volume-2',
  description: 'Raise, lower, set or mute the system volume (wpctl).',
  params: z
    .strictObject({
      mode: z.enum(['up', 'down', 'set', 'mute-toggle']).describe('Mode'),
      step: z.int().min(1).max(20).default(5).describe('Step (%)'),
      value: z.int().min(0).max(100).optional().describe('Volume (%) for "set"'),
    })
    .refine((p) => p.mode !== 'set' || p.value !== undefined, {
      message: 'value is required when mode is "set"',
      path: ['value'],
    }),
  run: async ({ mode, step, value }, ctx) => {
    if (mode === 'mute-toggle') {
      await execTool(ctx, 'wpctl', ['set-mute', SINK, 'toggle']);
      return;
    }
    const amount = mode === 'set' ? `${value}%` : `${step}%${mode === 'up' ? '+' : '-'}`;
    // -l 1.0 caps "up" at 100% so repeated taps never boost past it.
    await execTool(ctx, 'wpctl', ['set-volume', '-l', '1.0', SINK, amount]);
  },
});

export const audioMicMute = defineConnector({
  id: 'audio.mic-mute',
  title: 'Mute microphone',
  category: 'Media',
  icon: 'mic-off',
  description: 'Toggle mute on the default microphone (wpctl).',
  params: z.strictObject({}),
  run: async (_params, ctx) => {
    await execTool(ctx, 'wpctl', ['set-mute', '@DEFAULT_AUDIO_SOURCE@', 'toggle']);
  },
});
