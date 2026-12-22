import { describe, expect, it } from 'vitest';
import {
  activityText,
  backgroundTasks,
  modelName,
  nextCronTime,
  nextWakeup,
} from './claudeDetails.js';

describe('activityText', () => {
  it('says what a tool does, without commands, folders or web searches', () => {
    expect(activityText('Bash', { command: 'SECRET', description: 'Run the tests' })).toBe(
      'Running: Run the tests',
    );
    expect(activityText('Bash', { command: 'SECRET' })).toBe('Running a command');
    expect(activityText('Edit', { file_path: '/home/me/private/Grid.tsx' })).toBe(
      'Editing Grid.tsx',
    );
    expect(activityText('NotebookEdit', { notebook_path: '/a/n.ipynb' })).toBe('Editing n.ipynb');
    expect(activityText('Read', {})).toBe('Reading a file');
    expect(activityText('WebSearch', { query: 'SECRET' })).toBe('Searching the web');
    expect(activityText('WebFetch', { url: 'https://x.dev/a?token=SECRET' })).toBe('Reading x.dev');
    expect(activityText('Grep', { pattern: 'TODO', path: '/home/me' })).toBe('Searching for TODO');
    expect(activityText('mcp__db__run', { command: 'SECRET', query: 'SECRET' })).toBe(
      'Using mcp__db__run',
    );
    expect(activityText('Bash', { description: 'x'.repeat(500) })).toHaveLength(200);
  });
});

describe('modelName', () => {
  it.each([
    ['claude-opus-5-6', 'Opus 5.6'],
    ['claude-opus-5', 'Opus 5'],
    ['claude-haiku-5-5-20260401', 'Haiku 5.5'],
    ['claude-opus-4-6[1m]', 'Opus 4.6 (1M)'],
    ['claude-3-5-sonnet-20241022', 'claude-3-5-sonnet-20241022'],
    ['my-proxy/model', 'my-proxy/model'],
  ])('%s → %s', (id, name) => expect(modelName(id)).toBe(name));
});

describe('backgroundTasks', () => {
  it('keeps type and description, never a command', () => {
    expect(
      backgroundTasks([
        { id: 'a', type: 'shell', status: 'running', description: 'Dev server', command: 'SECRET' },
        { id: 'b', type: 'shell', description: 'SECRET --x', command: 'SECRET --x' },
        { type: 'monitor' },
        { description: 'no type' },
        'junk',
      ]),
    ).toEqual([
      { id: 'a', type: 'shell', description: 'Dev server' },
      { id: 'b', type: 'shell' },
      { type: 'monitor' },
    ]);
    expect(backgroundTasks(undefined)).toBeUndefined();
  });
});

describe('scheduled wake-ups', () => {
  // A Tuesday, 10:07:30 local time.
  const now = new Date(2026, 11, 22, 10, 7, 30).getTime();
  const at = (...a: [number, number, number, number, number]) => new Date(...a).getTime();
  it.each([
    ['*/5 * * * *', at(2026, 11, 22, 10, 10)],
    ['7 10 * * *', at(2026, 11, 23, 10, 7)],
    ['0 9 * * 1-5', at(2026, 11, 23, 9, 0)],
    ['30 8 * * 7', at(2026, 11, 27, 8, 30)],
    ['0 0 1 1 *', at(2027, 0, 1, 0, 0)],
    ['0 12 24 * 5', at(2026, 11, 24, 12, 0)],
    ['0 18,6 * * *', at(2026, 11, 22, 18, 0)],
  ])('%s', (schedule, next) => expect(nextCronTime(schedule, now)).toBe(next));

  it('an expression it cannot read gives nothing', () => {
    for (const s of ['', '* * * *', '61 * * * *', '@daily', '0 9 * * MON', '*/0 * * * *'])
      expect(nextCronTime(s, now)).toBeUndefined();
  });

  it('takes the first of several', () => {
    expect(nextWakeup([{ schedule: '0 18 * * *' }, { schedule: '0 12 * * *' }, 1], now)).toBe(
      at(2026, 11, 22, 12, 0),
    );
    expect(nextWakeup([], now)).toBeUndefined();
  });
});
