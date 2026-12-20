import { z } from 'zod';
import { defineConnector } from './define.js';

const httpUrl = z
  .string()
  .max(2048)
  .url()
  .refine((u) => {
    try {
      return ['http:', 'https:'].includes(new URL(u).protocol);
    } catch {
      return false;
    }
  }, 'Only http and https URLs are allowed');

export const webOpen = defineConnector({
  id: 'web.open',
  title: 'Open URL',
  category: 'Web',
  params: z.strictObject({ url: httpUrl }),
  run: async ({ url }, ctx) => {
    await ctx.run('gio', ['open', url]);
  },
});
