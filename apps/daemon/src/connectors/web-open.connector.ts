import { z } from 'zod';
import { defineConnector } from './define.js';
import { browserOptions, browserParam, openUrl } from './util/browser.js';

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
  }, 'Only http and https URLs are allowed')
  .describe('URL');

export const webOpen = defineConnector({
  id: 'web.open',
  title: 'Open URL',
  category: 'Web',
  icon: 'globe',
  needs: ['launcher'],
  description: 'Open a web page in the default browser, or in the browser you pick.',
  params: z.strictObject({ url: httpUrl, browser: browserParam }),
  options: { browser: browserOptions },
  run: async ({ url, browser }, ctx) => {
    await openUrl(ctx, url, browser);
  },
});
