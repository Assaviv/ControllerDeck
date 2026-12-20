import { z } from 'zod';
import { ConnectorError, defineConnector } from './define.js';

const Id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

/**
 * Switches the deck to a page and/or profile. It changes nothing on the PC: the deck sees
 * `flow.page` on a tile and switches locally, so `run` only fires if something else
 * invokes it, which is refused.
 */
export const flowPage = defineConnector({
  id: 'flow.page',
  title: 'Go to page',
  category: 'Flow',
  icon: 'book-open',
  description: 'Show another page or profile on the phone.',
  params: z
    .strictObject({
      pageId: Id.optional().describe('Page').meta({ widget: 'page-picker' }),
      profileId: Id.optional().describe('Profile').meta({ widget: 'profile-picker' }),
    })
    .refine((p) => p.pageId !== undefined || p.profileId !== undefined, {
      message: 'Pick a page or a profile',
    }),
  validate: (_params, scope) =>
    scope.depth > 0 ? 'page switching works only as a button of its own' : undefined,
  run: async () => {
    throw new ConnectorError('page switching happens on the phone');
  },
});
