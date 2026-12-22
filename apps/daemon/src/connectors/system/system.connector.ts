import { z } from 'zod';
import { ConnectorError, defineConnector } from '../define.js';
import { execTool } from '../../platform/linux/tools.js';

export const systemLock = defineConnector({
  id: 'system.lock',
  title: 'Lock screen',
  category: 'System',
  icon: 'lock',
  description: 'Lock the desktop session.',
  params: z.strictObject({}),
  run: async (_params, ctx) => {
    await execTool(ctx, 'loginctl', ['lock-session']);
  },
});

export const systemBrightness = defineConnector({
  id: 'system.brightness',
  title: 'Brightness',
  category: 'System',
  icon: 'sun',
  description:
    'Raise, lower or set the screen brightness (brightnessctl; laptops/backlights only).',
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
    const amount = mode === 'set' ? `${value}%` : `${value ?? 10}%${mode === 'up' ? '+' : '-'}`;
    try {
      await execTool(ctx, 'brightnessctl', ['-q', 'set', amount]);
    } catch (err) {
      if (err instanceof ConnectorError) throw err;
      // Non-zero exit: no backlight device (desktop monitor) or no permission.
      throw new ConnectorError('brightness is not supported on this display');
    }
  },
});

export const systemNotify = defineConnector({
  id: 'system.notify',
  title: 'Notification',
  category: 'System',
  icon: 'bell',
  description: 'Show a desktop notification.',
  params: z.strictObject({
    title: z.string().min(1).max(200).describe('Title'),
    body: z.string().max(1000).default('').describe('Body'),
  }),
  run: async ({ title, body }, ctx) => {
    // `--` so a title starting with "-" is never read as an option.
    await execTool(ctx, 'notify-send', ['-a', 'ControllerDeck', '--', title, body]);
  },
});
