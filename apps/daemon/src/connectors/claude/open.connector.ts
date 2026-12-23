import { z } from 'zod';
import { need } from '../../platform/platform.js';
import { ConnectorError, defineConnector } from '../define.js';
import { homeFolder } from '../files/home-folder.js';

/** The only arguments `claude` can get. Never free text. */
export const CLAUDE_ARGS = ['', '--continue', '--resume'] as const;

export const claudeOpen = defineConnector({
  id: 'claude.open',
  title: 'Open Claude Code',
  category: 'Dev',
  icon: 'bot',
  needs: ['terminal'],
  description: 'Start Claude Code in a project folder, in a new terminal window.',
  params: z.strictObject({
    project: homeFolder('Project folder'),
    args: z.enum(CLAUDE_ARGS).default('').describe('Session'),
  }),
  run: async ({ project, args }, ctx) => {
    // The absolute path goes to the terminal, so the terminal's own PATH doesn't matter.
    const claude = ctx.platform.paths.findProgram('claude');
    if (!claude) {
      throw new ConnectorError(
        "claude not found on the daemon's PATH (see controllerdeck.service)",
      );
    }
    await need(ctx.platform.terminal).open(project, args ? [claude, args] : [claude]);
  },
});
