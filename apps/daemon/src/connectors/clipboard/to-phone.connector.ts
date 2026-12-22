import { z } from 'zod';
import { need } from '../../platform/platform.js';
import { defineConnector } from '../define.js';

export const MAX_CLIPBOARD = 64 * 1024;

export const clipboardToPhone = defineConnector({
  id: 'clipboard.to-phone',
  title: 'Clipboard to phone',
  category: 'Clipboard',
  icon: 'clipboard-copy',
  needs: ['clipboard'],
  description: "Send the PC's clipboard text to the phone.",
  params: z.strictObject({}),
  run: async (_params, ctx) => {
    const text = await need(ctx.platform.clipboard).read();
    return { output: text.slice(0, MAX_CLIPBOARD) };
  },
});
