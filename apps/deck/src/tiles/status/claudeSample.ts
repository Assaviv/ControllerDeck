import {
  isClaudeSessionSource,
  type ClaudeUsageValue,
  type ClaudeValue,
  type StatusProps,
} from '@controllerdeck/protocol';

// Made-up values for the editor's previews of the Claude tiles, never the user's own.

export const SAMPLE_NOW = new Date(2026, 0, 7, 14, 0).getTime();
const MIN = 60_000;

/** The value to preview `props` with; undefined = this source previews as "no data". */
export function sampleOf(props: StatusProps): unknown {
  if (props.source === 'claude.usage') {
    const row = { severity: 'normal', active: false };
    return {
      state: 'ok',
      at: SAMPLE_NOW,
      limits: [
        { ...row, kind: 'session', group: 'session', percent: 31, resetsAt: SAMPLE_NOW + 90 * MIN },
        {
          ...row,
          kind: 'weekly_all',
          group: 'weekly',
          percent: 74,
          resetsAt: SAMPLE_NOW + 49 * 60 * MIN,
          active: true,
        },
      ],
    } satisfies ClaudeUsageValue;
  }
  if (!isClaudeSessionSource(props.source)) return undefined;
  const agent = { type: 'Explore', startedAt: SAMPLE_NOW - 2 * MIN };
  return {
    sessions: [
      {
        sessionId: 'sample',
        state: 'working',
        project: props.project ?? 'Project',
        message: '',
        at: SAMPLE_NOW,
        context: { tokens: 124_000, window: 200_000 },
        subagents: [
          { ...agent, id: 'a', state: 'running' },
          { ...agent, id: 'b', state: 'running' },
          { ...agent, id: 'c', state: 'done', endedAt: SAMPLE_NOW - MIN },
        ],
        activity: { tool: 'Edit', text: 'Editing Grid.tsx', since: SAMPLE_NOW - 3 * MIN },
        tokens: {
          input: 40_000,
          output: 60_000,
          cacheRead: 1_000_000,
          cacheWrite: 100_000,
          costUsd: 4.1,
        },
      },
    ],
  } satisfies ClaudeValue;
}
