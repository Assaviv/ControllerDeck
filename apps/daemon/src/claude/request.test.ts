import { describe, expect, it } from 'vitest';
import { ClaudeRequest } from '@controllerdeck/protocol';
import { permissionRequest, questionRequest } from './request.js';

const fields = (r: ClaudeRequest) =>
  r.kind === 'permission' ? Object.fromEntries(r.fields.map((f) => [f.name, f.text])) : {};

describe('what the sheet shows of a request (09/05)', () => {
  it('a command fits up to 4,000 characters; one more is cut', () => {
    const at = permissionRequest('Bash', { command: 'x'.repeat(4000), description: 'Do it' });
    expect(at.cut).toBe(false);
    expect(fields(at)).toEqual({ Command: 'x'.repeat(4000), 'Claude’s description': 'Do it' });
    const over = permissionRequest('Bash', { command: 'x'.repeat(4001) });
    expect(over.cut).toBe(true);
    expect(fields(over).Command).toHaveLength(4000);
  });

  it('a file change fits up to 16,000 characters with its path', () => {
    const input = { file_path: '/a', old_string: 'o'.repeat(8000), new_string: 'n'.repeat(7998) };
    expect(permissionRequest('Edit', input).cut).toBe(false);
    expect(permissionRequest('Edit', { ...input, file_path: '/ab' }).cut).toBe(true);
  });

  it('every other field is shown too', () => {
    const r = permissionRequest('Bash', { command: 'ls', dangerouslyDisableSandbox: true });
    expect(fields(r)).toEqual({ Command: 'ls', dangerouslyDisableSandbox: 'true' });
    expect(fields(permissionRequest('mcp__x__y', { a: { b: [1] } }))).toEqual({
      a: '{\n "b": [\n  1\n ]\n}',
    });
  });

  it('too much of anything is cut, and still a valid message', () => {
    const many = Object.fromEntries([...Array(100).keys()].map((i) => [`k${i}`, 'v']));
    const q = (n: number, o: number) => ({
      questions: Array(n).fill({ question: 'Q', options: Array(o).fill({ label: 'L' }) }),
    });
    for (const r of [
      permissionRequest('mcp__a__b', many),
      permissionRequest('mcp__a__b', { ['k'.repeat(200)]: 1 }),
      permissionRequest('m'.repeat(500), {}),
      questionRequest(q(5, 1)),
      questionRequest(q(1, 9)),
      questionRequest({ questions: [{ question: 'x'.repeat(4001), options: [] }] }),
    ]) {
      expect(r.cut).toBe(true);
      expect(ClaudeRequest.safeParse(r).success).toBe(true);
    }
  });

  it('odd input is no error', () => {
    for (const input of [{}, { questions: 'x' }, { questions: [null, 3, { options: {} }] }])
      expect(ClaudeRequest.safeParse(questionRequest(input)).success).toBe(true);
    const r = permissionRequest('constructor', { command: null, toString: 1 });
    expect(ClaudeRequest.safeParse(r).success).toBe(true);
  });

  it('never cuts an emoji in half', () => {
    const r = permissionRequest('Bash', { command: `${'x'.repeat(3999)}😀` });
    expect(fields(r).Command).toBe('x'.repeat(3999));
  });
});
