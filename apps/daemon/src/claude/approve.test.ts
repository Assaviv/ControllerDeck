import { mkdir, mkdtemp, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { answerQuestion, canAllow } from './approve.js';
import { permissionRequest, questionRequest } from './request.js';

const can = (tool: string, input: Record<string, unknown>, protectedDirs: string[] = []) =>
  canAllow(
    tool,
    input,
    tool === 'AskUserQuestion' ? questionRequest(input) : permissionRequest(tool, input),
    { cwd: '/work/proj', protectedDirs },
  );
const write = (file_path: string) => ({ file_path, content: 'x' });

describe('what a phone may allow (09/05)', () => {
  it('a request shown in full, of a known kind', () => {
    expect(can('Bash', { command: 'x'.repeat(4000) })).toBe(true);
    expect(can('Write', write('/work/proj/a.ts'))).toBe(true);
    expect(can('Edit', { file_path: 'a.ts', old_string: '', new_string: 'b' })).toBe(true);
    expect(can('WebFetch', { url: 'https://x.y', prompt: 'p' })).toBe(true);
    expect(can('mcp__server__tool', { a: 1 })).toBe(true);
  });

  it('nothing that is cut', () => {
    expect(can('Bash', { command: 'x'.repeat(4001) })).toBe(false);
    expect(can('Bash', { command: 'ls', description: 'x'.repeat(4001) })).toBe(false);
    expect(can('mcp__server__tool', { a: 'x'.repeat(4001) })).toBe(false);
    expect(can('Write', { file_path: '/a', content: 'x'.repeat(16_000) })).toBe(false);
  });

  it.each([
    'ExitPlanMode',
    'EnterPlanMode',
    'Agent',
    'Skill',
    'Monitor',
    'NewTool',
    'toString',
    '',
  ])('not %s', (tool) => expect(can(tool, { command: 'ls' })).toBe(false));

  it('nothing that lacks what it is about', () => {
    expect(can('Bash', {})).toBe(false);
    expect(can('Bash', { command: ['ls'] })).toBe(false);
    expect(can('Edit', { file_path: '/a', new_string: 'b' })).toBe(false);
  });

  it('no change of Claude’s settings or of this program’s files, also through a link', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cd-prot-'));
    await mkdir(join(dir, 'real/.claude'), { recursive: true });
    await mkdir(join(dir, 'deck'));
    await symlink(join(dir, 'real/.claude'), join(dir, 'innocent'));
    await symlink(join(dir, 'deck'), join(dir, 'alias'));
    for (const p of [
      '/work/proj/.claude/settings.json',
      '.claude/settings.local.json',
      'sub/../.claude/agents/a.md',
      '/home/x/.claude.json',
      '/work/proj/.mcp.json',
      join(dir, 'innocent/settings.json'),
      join(dir, 'deck/devices.json'),
      join(dir, 'alias/devices.json'),
      '~/.config/controllerdeck/devices.json',
      '/home/x/.claude.json ',
    ])
      expect([p, can('Write', write(p), [join(dir, 'deck')])]).toEqual([p, false]);
    expect(can('Write', write(join(dir, 'decks.txt')), [join(dir, 'deck')])).toBe(true);
    expect(can('Bash', { command: 'echo {} > ~/.claude/settings.json' })).toBe(false);
  });
});

describe('answers to a question (09/05)', () => {
  const q = (question: string, multiSelect: boolean, ...labels: string[]) => ({
    question,
    multiSelect,
    options: labels.map((label) => ({ label })),
  });
  const input = { questions: [q('Tea?', false, 'Yes', 'No'), q('With?', true, 'Milk', 'Lemon')] };

  it('are the original questions with the labels', () => {
    expect(answerQuestion(input, [['No'], ['Milk', 'Lemon']])).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: {
          behavior: 'allow',
          updatedInput: { ...input, answers: { 'Tea?': 'No', 'With?': 'Milk, Lemon' } },
        },
      },
    });
  });

  it.each([
    ['a label that wasn’t offered', [['Maybe'], ['Milk']]],
    ['a label of another question', [['Milk'], ['Milk']]],
    ['two where one is allowed', [['Yes', 'No'], ['Milk']]],
    ['the same twice', [['Yes'], ['Milk', 'Milk']]],
    ['none', [['Yes'], []]],
    ['too few', [['Yes']]],
    ['too many', [['Yes'], ['Milk'], ['Yes']]],
  ])('not %s', (_n, labels) => expect(answerQuestion(input, labels)).toBeUndefined());

  it('only when each answer has one meaning', () => {
    expect(can('AskUserQuestion', input)).toBe(true);
    expect(can('AskUserQuestion', { questions: [] })).toBe(false);
    expect(can('AskUserQuestion', { questions: [q('A', false, 'x', 'x')] })).toBe(false);
    expect(can('AskUserQuestion', { questions: [q('A', false)] })).toBe(false);
    expect(can('AskUserQuestion', { questions: [q('A', false, 'x'), q('A', false, 'y')] })).toBe(
      false,
    );
  });
});
