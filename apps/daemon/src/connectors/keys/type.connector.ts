import { z } from 'zod';
import { defineConnector } from '../define.js';
import { MAX_TYPE_LENGTH, typeText } from './ydotool.js';

export const keysType = defineConnector({
  id: 'keys.type',
  title: 'Type text',
  category: 'Keys',
  icon: 'type',
  description: 'Type text into the focused window (US layout).',
  params: z.strictObject({
    text: z.string().min(1).max(MAX_TYPE_LENGTH).describe('Text'),
  }),
  run: async (p, ctx) => {
    await typeText(ctx, p.text);
  },
});
