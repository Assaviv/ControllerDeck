import { z } from 'zod';
import { ConnectorError, defineConnector } from '../define.js';
import { execTool } from '../../platform/linux/tools.js';

export const MAX_CLIPBOARD = 64 * 1024;

export const clipboardToPhone = defineConnector({
  id: 'clipboard.to-phone',
  title: 'Clipboard to phone',
  category: 'Clipboard',
  icon: 'clipboard-copy',
  description: "Send the PC's clipboard text to the phone.",
  params: z.strictObject({}),
  run: async (_params, ctx) => {
    let stdout: string;
    try {
      ({ stdout } = await execTool(ctx, 'wl-paste', ['--no-newline', '--type', 'text']));
    } catch (err) {
      if (err instanceof ConnectorError) throw err;
      // wl-paste exits 1 for an empty clipboard or one with no text type (an image).
      throw new ConnectorError('clipboard has no text');
    }
    return { output: stdout.slice(0, MAX_CLIPBOARD) };
  },
});
