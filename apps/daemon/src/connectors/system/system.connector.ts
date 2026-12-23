import { z } from 'zod';
import { need } from '../../platform/platform.js';
import { defineConnector } from '../define.js';

export const systemLock = defineConnector({
  id: 'system.lock',
  title: 'Lock screen',
  category: 'System',
  icon: 'lock',
  needs: ['session'],
  limits: ({ session }) => (session.ok ? session.api.noLock : undefined),
  description: 'Lock the desktop session.',
  params: z.strictObject({}),
  run: async (_params, ctx) => {
    await need(ctx.platform.session).lock();
  },
});

export const systemBrightness = defineConnector({
  id: 'system.brightness',
  title: 'Brightness',
  category: 'System',
  icon: 'sun',
  needs: ['brightness'],
  description: 'Raise, lower or set the screen brightness (laptops/backlights only).',
  params: z
    .strictObject({
      mode: z.enum(['up', 'down', 'set']).describe('Mode'),
      value: z.int().min(1).max(100).optional().describe('Step or level (%)'),
    })
    .refine((p) => p.mode !== 'set' || p.value !== undefined, {
      message: 'value is required when mode is "set"',
      path: ['value'],
    }),
  run: async ({ mode, value }, ctx) => {
    await need(ctx.platform.brightness).change(mode, value ?? 10);
  },
});

export const systemNotify = defineConnector({
  id: 'system.notify',
  title: 'Notification',
  category: 'System',
  icon: 'bell',
  needs: ['session'],
  description: 'Show a desktop notification.',
  params: z.strictObject({
    title: z.string().min(1).max(200).describe('Title'),
    body: z.string().max(1000).default('').describe('Body'),
  }),
  run: async ({ title, body }, ctx) => {
    await need(ctx.platform.session).notify(title, body);
  },
});
