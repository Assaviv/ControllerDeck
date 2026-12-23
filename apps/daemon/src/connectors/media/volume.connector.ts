import { z } from 'zod';
import { need } from '../../platform/platform.js';
import { defineConnector } from '../define.js';

export const audioVolume = defineConnector({
  id: 'audio.volume',
  title: 'Volume',
  category: 'Media',
  icon: 'volume-2',
  needs: ['audio'],
  description: 'Raise, lower, set or mute the system volume.',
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
    const audio = need(ctx.platform.audio);
    if (mode === 'mute-toggle') return audio.toggleMute();
    // `value` is there for "set": the schema checks it.
    await audio.changeVolume(mode, mode === 'set' ? value! : step);
  },
});

export const audioMicMute = defineConnector({
  id: 'audio.mic-mute',
  title: 'Mute microphone',
  category: 'Media',
  icon: 'mic-off',
  needs: ['audio'],
  description: 'Toggle mute on the default microphone.',
  params: z.strictObject({}),
  run: async (_params, ctx) => {
    await need(ctx.platform.audio).toggleMicMute();
  },
});
