import { homedir } from 'node:os';
import { z } from 'zod';
import { defineConnector } from '../define.js';
import { homeFolder } from '../files/home-folder.js';
import { launchDetached } from '../util/detached.js';
import { requireTerminal, terminalArgs } from './terminal.js';

export const terminalNew = defineConnector({
  id: 'terminal.new',
  title: 'New terminal',
  category: 'Terminal',
  icon: 'terminal',
  description: 'Open a new terminal window, in a folder of your choice or your home folder.',
  params: z.strictObject({ cwd: homeFolder('Folder').optional() }),
  run: async ({ cwd }, ctx) => {
    const term = requireTerminal();
    await launchDetached(ctx, term.path, terminalArgs(term, cwd ?? homedir()));
  },
});
