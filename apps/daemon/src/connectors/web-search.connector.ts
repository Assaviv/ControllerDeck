import { z } from 'zod';
import { CANCELLED, ConnectorError, defineConnector } from './define.js';
import { browserOptions, browserParam, openUrl } from './util/browser.js';

/** `{q}` is replaced with the `encodeURIComponent`-ed query. */
export const SEARCH_ENGINES = {
  google: 'https://www.google.com/search?q={q}',
  github: 'https://github.com/search?q={q}&type=repositories',
  stackoverflow: 'https://stackoverflow.com/search?q={q}',
  youtube: 'https://www.youtube.com/results?search_query={q}',
  mdn: 'https://developer.mozilla.org/en-US/search?q={q}',
  npm: 'https://www.npmjs.com/search?q={q}',
} as const;

export type SearchEngine = keyof typeof SEARCH_ENGINES;

const ENGINE_LABELS: Record<SearchEngine, string> = {
  google: 'Google',
  github: 'GitHub',
  stackoverflow: 'Stack Overflow',
  youtube: 'YouTube',
  mdn: 'MDN',
  npm: 'npm',
};

export function searchUrl(engine: SearchEngine, query: string): string {
  return SEARCH_ENGINES[engine].replace('{q}', encodeURIComponent(query));
}

export const webSearch = defineConnector({
  id: 'web.search',
  title: 'Web search',
  category: 'Web',
  icon: 'search',
  needs: ['launcher'],
  description: 'Search the web. Leave the query empty to type it on the phone.',
  params: z.strictObject({
    engine: z
      .enum(Object.keys(SEARCH_ENGINES) as [SearchEngine, ...SearchEngine[]])
      .default('google')
      .describe('Search engine'),
    query: z.string().max(2000).optional().describe('Query (empty: ask on the phone)'),
    browser: browserParam,
  }),
  options: { browser: browserOptions },
  run: async ({ engine, query, browser }, ctx) => {
    let q = query?.trim();
    if (!q) {
      q = (
        await ctx.promptOnPhone(`Search ${ENGINE_LABELS[engine]}`, { placeholder: 'Search…' })
      ).trim();
      // Sending an empty prompt is the same as cancelling.
      if (!q) throw new ConnectorError(CANCELLED);
    }
    await openUrl(ctx, searchUrl(engine, q), browser);
  },
});
