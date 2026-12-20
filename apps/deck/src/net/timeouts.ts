/** Most connectors answer within a second or two. */
export const DEFAULT_INVOKE_TIMEOUT_MS = 5000;

/**
 * Connectors that may legitimately run longer than the default. Mirrors the daemon:
 * `scripts.run` kills the script after 60s, the interactive screenshot waits up to 120s.
 */
const LONG_RUNNING: Record<string, number> = {
  'scripts.run': 65_000,
  'system.screenshot': 130_000,
};

type Step = { connector?: unknown; params?: unknown; delayMs?: unknown };

/**
 * How long the deck waits for the `result` of an action before showing an error.
 * A sequence gets the default plus each step's own timeout (or its wait length).
 */
export function invokeTimeoutMs(
  action: { connector: string; params?: unknown } | undefined,
): number {
  if (!action) return DEFAULT_INVOKE_TIMEOUT_MS;
  if (action.connector !== 'flow.sequence') {
    return LONG_RUNNING[action.connector] ?? DEFAULT_INVOKE_TIMEOUT_MS;
  }
  const steps = (action.params as { steps?: unknown } | undefined)?.steps;
  let total = DEFAULT_INVOKE_TIMEOUT_MS;
  for (const step of Array.isArray(steps) ? (steps as Step[]) : []) {
    if (typeof step.delayMs === 'number') total += step.delayMs;
    else if (typeof step.connector === 'string')
      total += invokeTimeoutMs({ connector: step.connector, params: step.params });
  }
  return total;
}
