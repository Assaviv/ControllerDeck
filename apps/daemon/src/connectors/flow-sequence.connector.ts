import { z } from 'zod';
import { ConnectorError, defineConnector } from './define.js';

export const MAX_STEPS = 20;
export const MAX_DELAY_MS = 10_000;
/** A sequence may contain a sequence, but no deeper. */
export const MAX_SEQUENCE_DEPTH = 2;

const actionStep = z.strictObject({
  connector: z.string().min(1).max(64).describe('Action'),
  // Checked against the step's own connector by `validate` below, through the registry.
  params: z.record(z.string(), z.unknown()).default({}).describe('Settings'),
});

const delayStep = z.strictObject({
  delayMs: z.number().int().min(0).max(MAX_DELAY_MS).describe('Wait (ms)'),
});

const steps = z
  .array(z.union([actionStep, delayStep]))
  .min(1)
  .max(MAX_STEPS)
  .describe('Steps')
  .meta({ widget: 'sequence' });

const userMessage = (err: unknown) =>
  err instanceof ConnectorError ? err.message || 'failed' : 'failed';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const flowSequence = defineConnector({
  id: 'flow.sequence',
  title: 'Sequence',
  category: 'Flow',
  icon: 'list-ordered',
  description: 'Run several actions in order, with optional waits between them.',
  params: z.strictObject({
    steps,
    stopOnError: z.boolean().default(true).describe('Stop at the first failed step'),
  }),
  singleFlight: true,
  // Every step is checked before any step runs (invoke) or before the tile is saved.
  validate: ({ steps }, scope) => {
    if (scope.depth >= MAX_SEQUENCE_DEPTH) {
      return `sequences can be nested only ${MAX_SEQUENCE_DEPTH} deep`;
    }
    for (const [i, step] of steps.entries()) {
      if ('delayMs' in step) continue;
      const r = scope.validate(step.connector, step.params);
      if (!r.ok) return `step ${i + 1}: ${r.error}`;
    }
    return undefined;
  },
  run: async ({ steps, stopOnError }, ctx) => {
    const failed: string[] = [];
    for (const [i, step] of steps.entries()) {
      if ('delayMs' in step) {
        await sleep(step.delayMs);
        continue;
      }
      try {
        await ctx.runStep(step.connector, step.params);
      } catch (err) {
        if (!(err instanceof ConnectorError)) {
          ctx.log.warn({ err, step: i + 1, connector: step.connector }, 'sequence step failed');
        }
        const msg = `step ${i + 1}: ${userMessage(err)}`;
        if (stopOnError) throw new ConnectorError(msg.slice(0, 200));
        failed.push(msg);
      }
    }
    if (failed.length) throw new ConnectorError(failed.join('; ').slice(0, 200));
  },
});
