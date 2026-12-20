import { z } from 'zod';
import { ConnectorError, defineConnector } from '../define.js';
import { homeFolder } from '../files/home-folder.js';
import { launchDetached } from '../util/detached.js';
import { findOnPath } from '../util/which.js';

/** Resolved once at startup. */
export const codeBin: string | undefined = findOnPath('code');

export const devOpenInVSCode = defineConnector({
  id: 'dev.open-in-vscode',
  title: 'Open in VS Code',
  category: 'Dev',
  icon: 'code',
  description: 'Open a folder in Visual Studio Code.',
  params: z.strictObject({ folder: homeFolder('Folder') }),
  run: async ({ folder }, ctx) => {
    if (!codeBin) throw new ConnectorError('VS Code (code) is not installed');
    // `--` so the folder can never be read as an option (it is absolute anyway).
    await launchDetached(ctx, codeBin, ['--', folder]);
  },
});
