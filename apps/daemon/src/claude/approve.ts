import { realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import type { ClaudeRequest } from '@controllerdeck/protocol';
import { isObj, type Input } from '../status/claudeDetails.js';

// Which requests a phone may allow, and what Claude Code gets back (09/05). Fixed parts only:
// never `updatedPermissions`, so no lasting rule and no change of mode can come from a phone.

/** The tools a phone may allow, with the fields that must be there to know what they do. An
 * unknown tool is allowed on the PC only; so are leaving plan mode and starting agents. */
const ALLOWABLE: Record<string, readonly string[]> = {
  Bash: ['command'],
  Edit: ['file_path', 'old_string', 'new_string'],
  Write: ['file_path', 'content'],
  MultiEdit: ['file_path'],
  NotebookEdit: ['notebook_path'],
  Read: ['file_path'],
  Glob: ['pattern'],
  Grep: ['pattern'],
  WebFetch: ['url'],
  WebSearch: ['query'],
};
const WRITES = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/** Follows links as far as the path exists. */
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(real(parent), basename(path));
  }
}

/** Claude's settings, in any project, and the given folders. */
function isProtected(path: string, cwd: string | undefined, dirs: readonly string[]): boolean {
  // Claude Code may read these as another path than the one checked here.
  if (path.startsWith('~') || path !== path.trim()) return true;
  const asked = resolve(cwd ?? '/', path);
  return [asked, real(asked)].some(
    (p) =>
      p.split(sep).includes('.claude') ||
      ['.claude.json', '.mcp.json'].includes(basename(p)) ||
      dirs.some((d) => [d, real(d)].some((dir) => p === dir || p.startsWith(dir + sep))),
  );
}

const texts = (v: unknown): string[] | undefined =>
  Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x.trim())
    ? (v as string[])
    : undefined;
const unique = (v: string[] | undefined) => v !== undefined && new Set(v).size === v.length;
const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => (isObj(x) ? x : {})) : []);

/** Whether a phone may allow this (or answer it, for a question). It must have been shown in
 * full. */
export function canAllow(
  tool: string,
  input: Input,
  request: ClaudeRequest,
  where: { cwd?: string; protectedDirs: readonly string[] },
): boolean {
  if (request.cut) return false;
  if (request.kind === 'question') {
    const qs = list(input.questions);
    // The answers go by the question's text, and an answer is a label.
    return (
      unique(texts(qs.map((q) => q.question))) &&
      qs.every((q) => unique(texts(list(q.options).map((o) => o.label))))
    );
  }
  if (/^mcp__./.test(tool)) return true;
  if (!Object.hasOwn(ALLOWABLE, tool)) return false;
  if (!ALLOWABLE[tool]!.every((k) => Object.hasOwn(input, k) && typeof input[k] === 'string'))
    return false;
  // Only the plain cases: a command can reach a file in endless ways, and it is shown in full.
  if (tool === 'Bash') return !/\.claude(\.json|\/settings)/.test(input.command as string);
  if (WRITES.has(tool))
    return !isProtected(
      (input.file_path ?? input.notebook_path) as string,
      where.cwd,
      where.protectedDirs,
    );
  return true;
}

const output = (decision: object) => ({
  hookSpecificOutput: { hookEventName: 'PermissionRequest', decision },
});
export type HookOutput = ReturnType<typeof output>;

export const ALLOW = output({ behavior: 'allow' });
export const DENY = output({ behavior: 'deny', message: 'Denied from the phone' });

/** The labels picked, one list per question; undefined when they don't fit the question. */
export function answerQuestion(input: Input, labels: string[][]): HookOutput | undefined {
  const qs = list(input.questions);
  if (labels.length !== qs.length) return undefined;
  for (const [i, picked] of labels.entries()) {
    const offered = list(qs[i]!.options).map((o) => o.label);
    if (picked.length < 1 || (picked.length > 1 && qs[i]!.multiSelect !== true)) return undefined;
    if (!unique(picked) || !picked.every((l) => offered.includes(l))) return undefined;
  }
  const answers = Object.fromEntries(
    qs.map((q, i) => [q.question as string, labels[i]!.join(', ')]),
  );
  return output({ behavior: 'allow', updatedInput: { ...input, answers } });
}
