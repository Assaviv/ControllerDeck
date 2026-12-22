import { z } from 'zod';
import { need } from '../../platform/platform.js';
import { defineConnector } from '../define.js';
import { parseKeys } from './names.js';

const combo = z
  .string()
  .max(100)
  .superRefine((value, ctx) => {
    const r = parseKeys(value);
    if (!r.ok) ctx.addIssue({ code: 'custom', message: r.error });
  })
  .describe('Keys')
  .meta({ widget: 'key-combo' });

export const keysCombo = defineConnector({
  id: 'keys.combo',
  title: 'Key combo',
  category: 'Keys',
  icon: 'keyboard',
  needs: ['keys'],
  description: 'Press a keyboard shortcut in the focused window, e.g. Alt+Left for Back.',
  params: z.strictObject({ combo }),
  run: async (p, ctx) => {
    await need(ctx.platform.keys).combo(p.combo);
  },
});
