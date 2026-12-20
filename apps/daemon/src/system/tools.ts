import { ConnectorError, type ConnectorContext } from '../connectors/define.js';
import type { ExecOptions, ExecResult } from '../exec.js';

/** `ctx.exec`, but a missing binary becomes a phone-visible "`cmd` is not installed". */
export async function execTool(
  ctx: Pick<ConnectorContext, 'exec'>,
  cmd: string,
  args: readonly string[],
  opts?: ExecOptions,
): Promise<ExecResult> {
  try {
    return await ctx.exec(cmd, args, opts);
  } catch (err) {
    if ((err as { code?: unknown }).code === 'ENOENT') {
      throw new ConnectorError(`${cmd} is not installed`);
    }
    throw err;
  }
}
