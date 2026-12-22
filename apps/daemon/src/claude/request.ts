import { CLAUDE_REQUEST_LIMITS as L, type ClaudeRequest } from '@controllerdeck/protocol';
import { isObj, type Input } from '../status/claudeDetails.js';

// Turns a tool call that Claude Code asks about into what the sheet shows (09/05): every field
// of its input, so that nothing is approved unseen. What doesn't fit is cut, and says so.

/** The fields that say what a tool does, first and with a readable name. */
const MAIN: Record<string, readonly (readonly [key: string, name: string])[]> = {
  Bash: [['command', 'Command']],
  Edit: [
    ['file_path', 'File'],
    ['old_string', 'Old text'],
    ['new_string', 'New text'],
  ],
  Write: [
    ['file_path', 'File'],
    ['content', 'Content'],
  ],
  WebFetch: [['url', 'Address']],
  WebSearch: [['query', 'Search for']],
};
/** Fields of other names that need explaining. */
const NAMES: Record<string, string> = { description: 'Claude’s description' };

/** Hands out at most `left` characters. */
class Budget {
  cut = false;
  constructor(private left: number) {}

  take(s: string): string {
    if (s.length <= this.left) {
      this.left -= s.length;
      return s;
    }
    this.cut = true;
    const part = s.slice(0, this.left).replace(/[\uD800-\uDBFF]$/, ''); // half an emoji
    this.left = 0;
    return part;
  }
}

const show = (v: unknown): string =>
  typeof v === 'string' ? v : (JSON.stringify(v, null, 1) ?? String(v));

export function permissionRequest(tool: string, input: Input): ClaudeRequest {
  const max = tool === 'Edit' || tool === 'Write' ? L.change : L.text;
  // The rest has a budget of its own, so a description never pushes out the command.
  const main = new Budget(max);
  const rest = new Budget(L.text);
  const own = Object.hasOwn(MAIN, tool) ? MAIN[tool]! : [];
  const fields = own
    .filter(([key]) => Object.hasOwn(input, key))
    .map(([key, name]) => ({ name, text: main.take(show(input[key])) }));
  for (const [key, value] of Object.entries(input)) {
    if (own.some(([k]) => k === key)) continue;
    if (fields.length >= L.fields || key.length > L.name) {
      rest.cut = true;
      break;
    }
    const name = Object.hasOwn(NAMES, key) ? NAMES[key]! : key;
    fields.push({ name, text: rest.take(show(value)) });
  }
  return {
    kind: 'permission',
    tool: tool.slice(0, L.name),
    fields,
    cut: main.cut || rest.cut || tool.length > L.name,
  };
}

export function questionRequest(input: Input): ClaudeRequest {
  const b = new Budget(L.text);
  const list = (v: unknown, max: number) => {
    const all = Array.isArray(v) ? v.filter(isObj) : [];
    if (all.length > max) b.cut = true;
    return all.slice(0, max);
  };
  const opt = (key: string, v: unknown) => (typeof v === 'string' && v ? { [key]: b.take(v) } : {});
  const str = (v: unknown) => b.take(typeof v === 'string' ? v : '');
  return {
    kind: 'question',
    questions: list(input.questions, L.questions).map((q) => ({
      ...opt('header', q.header),
      question: str(q.question),
      multiSelect: q.multiSelect === true,
      options: list(q.options, L.options).map((o) => ({
        label: str(o.label),
        ...opt('description', o.description),
        ...opt('preview', o.preview),
      })),
    })),
    cut: b.cut,
  };
}
