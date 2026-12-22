import { ConnectorError } from '../../connectors/define.js';
import type { Exec, ExecOptions, ExecResult } from '../../exec.js';

/** `exec`, but a missing binary becomes a phone-visible "`cmd` is not installed". */
export async function execTool(
  { exec }: { exec: Exec },
  cmd: string,
  args: readonly string[],
  opts?: ExecOptions,
): Promise<ExecResult> {
  try {
    return await exec(cmd, args, opts);
  } catch (err) {
    if ((err as { code?: unknown }).code === 'ENOENT') {
      throw new ConnectorError(`${cmd} is not installed`);
    }
    throw err;
  }
}
