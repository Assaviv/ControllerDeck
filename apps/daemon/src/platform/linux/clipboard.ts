import { ConnectorError } from '../../connectors/define.js';
import type { Clipboard } from '../platform.js';
import type { LinuxDeps } from './index.js';
import { execTool } from './tools.js';

export function createClipboard(deps: LinuxDeps): Clipboard {
  return {
    read: async () => {
      try {
        const args = ['--no-newline', '--type', 'text'];
        return (await execTool(deps, 'wl-paste', args)).stdout;
      } catch (err) {
        if (err instanceof ConnectorError) throw err;
        // wl-paste exits 1 for an empty clipboard or one with no text type (an image).
        throw new ConnectorError('clipboard has no text');
      }
    },
    write: async (text) => {
      // Text on stdin, never in argv (it would show in `ps`).
      // wl-copy forks to keep serving the clipboard; don't wait on its output pipes.
      await execTool(deps, 'wl-copy', [], { input: text, ignoreOutput: true });
    },
  };
}
