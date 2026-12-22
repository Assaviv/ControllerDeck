import { z } from 'zod';
import { defineConnector } from '../define.js';
import { homeFolder } from './home-folder.js';

export const filesOpenFolder = defineConnector({
  id: 'files.open-folder',
  title: 'Open folder',
  category: 'Files',
  icon: 'folder-open',
  needs: ['launcher'],
  description: 'Open a folder in your home directory in the file manager.',
  params: z.strictObject({ path: homeFolder('Folder') }),
  run: async ({ path }, ctx) => {
    await ctx.open(path);
  },
});
