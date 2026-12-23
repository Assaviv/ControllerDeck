import { z } from 'zod';
import { MAX_TYPE_LENGTH, need } from '../../platform/platform.js';
import { defineConnector } from '../define.js';

export const keysType = defineConnector({
  id: 'keys.type',
  title: 'Type text',
  category: 'Keys',
  icon: 'type',
  needs: ['keys'],
  description: 'Type text into the focused window (US layout).',
  params: z.strictObject({
    text: z.string().min(1).max(MAX_TYPE_LENGTH).describe('Text'),
  }),
  run: async (p, ctx) => {
    await need(ctx.platform.keys).type(p.text);
  },
});
