import { z } from 'zod';
import { need } from '../../platform/platform.js';
import { defineConnector } from '../define.js';

export const clipboardPaste = defineConnector({
  id: 'clipboard.paste',
  title: 'Paste snippet',
  category: 'Clipboard',
  icon: 'clipboard-paste',
  needs: ['keys'],
  description:
    'Paste into the focused window: a text snippet, or (with no text) whatever is already on the clipboard.',
  params: z.strictObject({
    text: z
      .string()
      .min(1)
      .max(65536)
      .optional()
      .describe('Text (leave empty to just press the paste keys)'),
    pasteWith: z
      .enum(['Ctrl+V', 'Ctrl+Shift+V'])
      .default('Ctrl+V')
      .describe('Paste keys (Ctrl+Shift+V for terminals)'),
  }),
  run: async ({ text, pasteWith }, ctx) => {
    const keys = need(ctx.platform.keys);
    if (text !== undefined) await need(ctx.platform.clipboard).write(text);
    await keys.combo(pasteWith);
  },
});
