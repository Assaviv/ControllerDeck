import { constants } from 'node:fs';
import { open, realpath, type FileHandle } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';

// Reads numbers and the title out of a Claude Code session's transcript (09/01, 09/06). The only module that knows
// the file's format, which is internal to Claude Code and can change: whatever isn't
// recognised is skipped, and the field it would have given stays out. Lines hold the whole
// conversation, so nothing but numbers and that title leaves this file, and no line is logged.

/** How much of the end is read the first time (these files reach tens of MB). */
export const FIRST_READ_BYTES = 1024 * 1024;
const CHUNK_BYTES = 1024 * 1024;
/** A longer line (a huge tool result) is skipped instead of held in memory. */
const MAX_LINE_BYTES = 4 * 1024 * 1024;

export const claudeProjectsDir = () =>
  join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');

/**
 * Opens a transcript that a hook named, or returns undefined. After following links it must
 * be a normal `.jsonl` file inside Claude's projects folder. The caller closes it.
 */
export async function openTranscript(
  path: string,
  projectsDir: string,
): Promise<FileHandle | undefined> {
  if (!isAbsolute(path)) return undefined;
  let file: FileHandle | undefined;
  try {
    const [real, root] = await Promise.all([realpath(path), realpath(projectsDir)]);
    if (!real.startsWith(root + sep) || !real.endsWith('.jsonl')) return undefined;
    // NONBLOCK: opening a pipe must not hang. NOFOLLOW: `real` has no link left to follow.
    file = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if ((await file.stat()).isFile()) return file;
  } catch {
    // Missing or unreadable: the same as not accepted.
  }
  await file?.close();
  return undefined;
}

export interface TranscriptInfo {
  /** Tokens sent with the main conversation's last answer, and when that was. */
  context?: { tokens: number; at: number };
  /** The conversation was compacted and has no answer since. */
  compacted?: true;
  tokens?: { input: number; output: number; cacheRead: number; cacheWrite: number; since?: number };
  costUsd?: number;
  /** The last name Claude Code gave the session, as written. */
  title?: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** Follows one transcript: each `read` takes only what was added since the last one. */
export class TranscriptReader {
  info: TranscriptInfo = {};
  private ino = -1;
  /** Start of the first line not handled yet. */
  private offset = 0;
  /** Inside a line that is skipped: the cut first one, or one that is too long. */
  private skipping = false;
  /** Whether the start of the file was left out. */
  private partial = false;
  /** Answers already counted: one answer takes a line per content block. */
  private readonly counted = new Set<string>();

  constructor(
    readonly path: string,
    private readonly projectsDir: string,
  ) {}

  /** Never rejects. A file that can't be read leaves `info` empty. */
  async read(): Promise<void> {
    const file = await openTranscript(this.path, this.projectsDir);
    if (!file) return this.reset(0);
    try {
      const { size, ino } = await file.stat();
      if (ino !== this.ino || size < this.offset) {
        this.reset(Math.max(0, size - FIRST_READ_BYTES));
        this.ino = ino;
      }
      await this.readTo(file, size);
    } catch {
      this.reset(0);
    } finally {
      await file.close().catch(() => {});
    }
  }

  private reset(offset: number): void {
    this.info = {};
    this.ino = -1;
    this.offset = offset;
    this.partial = this.skipping = offset > 0;
    this.counted.clear();
  }

  private async readTo(file: FileHandle, size: number): Promise<void> {
    /** The start of a line whose end isn't read yet; it begins at `offset`. */
    let rest: Buffer = Buffer.alloc(0);
    let pos = this.offset;
    while (pos < size) {
      const chunk = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, size - pos));
      const { bytesRead } = await file.read(chunk, 0, chunk.length, pos);
      if (bytesRead === 0) return;
      pos += bytesRead;
      const data = Buffer.concat([rest, chunk.subarray(0, bytesRead)]);
      let start = 0;
      for (let end = data.indexOf(10); end !== -1; end = data.indexOf(10, start)) {
        if (!this.skipping) this.line(data.subarray(start, end));
        this.skipping = false;
        start = end + 1;
      }
      rest = data.subarray(start);
      this.offset = pos - rest.length;
      if (this.skipping || rest.length > MAX_LINE_BYTES) {
        this.skipping = true;
        this.offset = pos;
        rest = Buffer.alloc(0);
      }
    }
  }

  private line(raw: Buffer): void {
    // Most lines (and all the large ones) are something else: don't parse those.
    const wanted = ['"usage"', '"compact_boundary"', '"cost-state"', '"ai-title"'];
    if (!wanted.some((w) => raw.includes(w))) return;
    let o: unknown;
    try {
      o = JSON.parse(raw.toString('utf8'));
    } catch {
      return;
    }
    if (!isObj(o) || o.isSidechain === true) return;
    if (o.type === 'assistant') this.answer(o);
    else if (o.type === 'system' && o.subtype === 'compact_boundary') {
      delete this.info.context;
      this.info.compacted = true;
    } else if (o.type === 'cost-state') {
      const usd = o.totalCostUSD;
      if (typeof usd === 'number' && usd >= 0 && o.hasUnknownModelCost !== true)
        this.info.costUsd = usd;
    } else if (o.type === 'ai-title' && typeof o.aiTitle === 'string') {
      this.info.title = o.aiTitle;
    }
  }

  private answer(o: Obj): void {
    const m = o.message;
    // Claude Code writes its own error messages as answers that used nothing.
    if (o.isApiErrorMessage === true || !isObj(m) || m.model === '<synthetic>') return;
    const at = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
    if (!isObj(m.usage) || typeof m.id !== 'string' || !isCount(at)) return;
    const {
      input_tokens: input,
      output_tokens: output,
      cache_read_input_tokens: cacheRead,
      cache_creation_input_tokens: cacheWrite,
    } = m.usage;
    if (!isCount(input) || !isCount(output) || !isCount(cacheRead) || !isCount(cacheWrite)) return;
    this.info.context = { tokens: input + cacheRead + cacheWrite, at };
    delete this.info.compacted;
    if (this.counted.has(m.id)) return;
    this.counted.add(m.id);
    // Claude Code's total was written before this answer, so it is too low now.
    delete this.info.costUsd;
    const t = this.info.tokens;
    this.info.tokens = {
      input: (t?.input ?? 0) + input,
      output: (t?.output ?? 0) + output,
      cacheRead: (t?.cacheRead ?? 0) + cacheRead,
      cacheWrite: (t?.cacheWrite ?? 0) + cacheWrite,
      ...(this.partial ? { since: t?.since ?? at } : {}),
    };
  }
}
