import { homedir } from 'node:os';
import { z } from 'zod';
import { ConnectorError, defineConnector } from '../define.js';
import { listScripts, resolveScript, scriptsDir } from './resolve.js';

export const SCRIPT_TIMEOUT_MS = 60_000;
export const MAX_SCRIPT_OUTPUT = 4096;

export const scriptsRun = defineConnector({
  id: 'scripts.run',
  title: 'Run script',
  category: 'Scripts',
  icon: 'file-terminal',
  description: 'Run one of your scripts from ~/.config/controllerdeck/scripts (no arguments).',
  params: z.strictObject({
    script: z
      .string()
      .max(128)
      .regex(/^[\w.-]+$/, 'Not a script name')
      .describe('Script')
      .meta({ widget: 'script-picker' }),
  }),
  options: {
    script: async (ctx) =>
      (await listScripts(scriptsDir(ctx.platform))).map((n) => ({ value: n, label: n })),
  },
  run: async ({ script }, ctx) => {
    const r = await resolveScript(scriptsDir(ctx.platform), script);
    if (!r.ok) throw new ConnectorError(r.error);
    try {
      const { stdout } = await ctx.exec(r.path, [], {
        timeoutMs: SCRIPT_TIMEOUT_MS,
        cwd: homedir(),
      });
      return { output: stdout.slice(0, MAX_SCRIPT_OUTPUT) };
    } catch (err) {
      const e = err as { timedOut?: boolean; exitCode?: number };
      if (e.timedOut) throw new ConnectorError('script timed out after 60s');
      if (typeof e.exitCode === 'number') {
        throw new ConnectorError(`script exited with code ${e.exitCode}`);
      }
      throw err;
    }
  },
});
