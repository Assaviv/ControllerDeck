import { homedir } from 'node:os';
import { z } from 'zod';
import { need } from '../../platform/platform.js';
import { defineConnector } from '../define.js';
import { homeFolder } from '../files/home-folder.js';

export const terminalNew = defineConnector({
  id: 'terminal.new',
  title: 'New terminal',
  category: 'Terminal',
  icon: 'terminal',
  needs: ['terminal'],
  description: 'Open a new terminal window, in a folder of your choice or your home folder.',
  params: z.strictObject({ cwd: homeFolder('Folder').optional() }),
  run: async ({ cwd }, ctx) => {
    await need(ctx.platform.terminal).open(cwd ?? homedir());
  },
});
