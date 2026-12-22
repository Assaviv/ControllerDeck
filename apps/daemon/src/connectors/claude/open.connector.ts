import { z } from 'zod';
import { ConnectorError, defineConnector } from '../define.js';
import { homeFolder } from '../files/home-folder.js';
import { requireTerminal, terminalArgs } from '../terminal/terminal.js';
import { launchDetached } from '../util/detached.js';
import { findOnPath, userBinDirs } from '../util/which.js';

/** The only arguments `claude` can get. Never free text. */
export const CLAUDE_ARGS = ['', '--continue', '--resume'] as const;

/**
 * PATH first, then `~/.local/bin` (where the native installer
 * puts it, and which a systemd user unit's PATH usually lacks). The absolute path is
 * passed to the terminal, so the terminal's own PATH doesn't matter.
 */
export const findClaude = () => findOnPath('claude', process.env.PATH, userBinDirs());

/** Resolved once at startup. */
export const claudeBin: string | undefined = findClaude();

export const claudeOpen = defineConnector({
  id: 'claude.open',
  title: 'Open Claude Code',
  category: 'Dev',
  icon: 'bot',
  description: 'Start Claude Code in a project folder, in a new terminal window.',
  params: z.strictObject({
    project: homeFolder('Project folder'),
    args: z.enum(CLAUDE_ARGS).default('').describe('Session'),
  }),
  run: async ({ project, args }, ctx) => {
    if (!claudeBin) {
      throw new ConnectorError(
        "claude not found on the daemon's PATH (see controllerdeck.service)",
      );
    }
    const term = requireTerminal();
    const command = args ? [claudeBin, args] : [claudeBin];
    await launchDetached(ctx, term.path, terminalArgs(term, project, command));
  },
});
