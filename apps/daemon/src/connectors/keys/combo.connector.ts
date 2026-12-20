import { z } from 'zod';
import { defineConnector } from '../define.js';
import { parseCombo } from './keymap.js';
import { sendCombo } from './ydotool.js';

const combo = z
  .string()
  .max(100)
  .superRefine((value, ctx) => {
    const r = parseCombo(value);
    if (!r.ok) ctx.addIssue({ code: 'custom', message: r.error });
  })
  .describe('Keys')
  .meta({ widget: 'key-combo' });

export const keysCombo = defineConnector({
  id: 'keys.combo',
  title: 'Key combo',
  category: 'Keys',
  icon: 'keyboard',
  description: 'Press a keyboard shortcut in the focused window, e.g. Alt+Left for Back.',
  params: z.strictObject({ combo }),
  run: async (p, ctx) => {
    await sendCombo(ctx, p.combo);
  },
});
