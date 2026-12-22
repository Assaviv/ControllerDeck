import { z } from 'zod';
import { defineConnector } from '../define.js';
import { sendCombo } from '../keys/ydotool.js';
import { execTool } from '../../platform/linux/tools.js';

export const clipboardPaste = defineConnector({
  id: 'clipboard.paste',
  title: 'Paste snippet',
  category: 'Clipboard',
  icon: 'clipboard-paste',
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
    if (text === undefined) return sendCombo(ctx, pasteWith);
    // Text on stdin, never in argv (it would show in `ps`).
    // wl-copy forks to keep serving the clipboard; don't wait on its output pipes.
    await execTool(ctx, 'wl-copy', [], { input: text, ignoreOutput: true });
    await sendCombo(ctx, pasteWith);
  },
});
