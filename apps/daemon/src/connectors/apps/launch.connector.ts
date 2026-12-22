import { z } from 'zod';
import { need } from '../../platform/platform.js';
import { defineConnector } from '../define.js';
import { appId, appOption } from '../util/app-id.js';

export const appsLaunch = defineConnector({
  id: 'apps.launch',
  title: 'Launch app',
  category: 'Apps',
  icon: 'app-window',
  needs: ['apps'],
  description: 'Start an installed application.',
  params: z.strictObject({ app: appId(255).describe('App').meta({ widget: 'app-picker' }) }),
  options: {
    app: async (ctx) => (await need(ctx.platform.apps).list()).slice(0, 1000).map(appOption),
  },
  run: async ({ app }, ctx) => {
    await need(ctx.platform.apps).launch(app);
  },
});
