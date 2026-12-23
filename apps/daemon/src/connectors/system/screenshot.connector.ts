import { z } from 'zod';
import { need } from '../../platform/platform.js';
import { defineConnector } from '../define.js';

export const systemScreenshot = defineConnector({
  id: 'system.screenshot',
  title: 'Screenshot',
  category: 'System',
  icon: 'camera',
  needs: ['session'],
  limits: ({ session }) => {
    const reason = session.ok ? session.api.noScreenshot : undefined;
    return typeof reason === 'object' ? { mode: reason } : reason;
  },
  description: 'Take a screenshot of the whole screen, or open the screenshot tool.',
  params: z.strictObject({
    mode: z.enum(['interactive', 'screen']).default('interactive').describe('Mode'),
  }),
  run: async ({ mode }, ctx) => {
    await need(ctx.platform.session).screenshot(mode);
  },
});
