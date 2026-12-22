import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ClaudeAsks } from '../claude/asks.js';
import { ClaudeHookBody, type ClaudeStatus } from '../status/claude.js';

// `POST /hooks/claude` (05/03): Claude Code's hooks (scripts/hooks/claude-hook.sh) report
// session state here. Not a phone route: it is authenticated by its own token, kept in the
// config dir, so a hook never holds a device token. The global Host/Origin guard still runs
// (curl sends no Origin, so nothing needs exempting; a browser page with a foreign Origin is
// refused before the token is even looked at).

export const HOOK_TOKEN_FILE = 'hook-token';
export const HOOK_HEADER = 'x-controllerdeck-hook';
/** When the hook script started (epoch ms): async hooks can arrive in the wrong order. */
export const HOOK_SENT_HEADER = 'x-controllerdeck-sent';
/** Large enough for a tool call that writes a big file (its content is in the hook JSON). */
export const HOOK_BODY_LIMIT = 1024 * 1024;

/** Reads `<dir>/hook-token`, creating it (mode 0600) when missing or empty. */
export async function loadHookToken(dir: string): Promise<string> {
  const file = join(dir, HOOK_TOKEN_FILE);
  try {
    const token = (await readFile(file, 'utf8')).trim();
    if (token) return token;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const token = randomBytes(32).toString('base64url');
  await writeFile(file, `${token}\n`, { mode: 0o600 });
  return token;
}

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Constant-time compare (hashing first makes the lengths equal). */
export function tokenMatches(given: unknown, expected: string): boolean {
  if (typeof given !== 'string' || given.length === 0) return false;
  return timingSafeEqual(digest(given), digest(expected));
}

function sentAt(req: FastifyRequest): number | undefined {
  const sent = Number(req.headers[HOOK_SENT_HEADER]);
  return Number.isSafeInteger(sent) && sent > 0 ? sent : undefined;
}

export function registerClaudeHook(
  app: FastifyInstance,
  token: string,
  status: ClaudeStatus,
  asks: ClaudeAsks,
) {
  const guard = {
    bodyLimit: HOOK_BODY_LIMIT,
    // Checked before the body is read, so an unauthenticated client can't make us parse it.
    onRequest: async (req: FastifyRequest, reply: FastifyReply) => {
      if (!tokenMatches(req.headers[HOOK_HEADER], token)) {
        return reply.code(401).send({ error: 'unauthorized' });
      }
    },
  };
  app.post('/hooks/claude', guard, async (req, reply) => {
    const body = ClaudeHookBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'bad_request' });
    // Events we don't track get the same answer: the hook has nothing to do differently.
    const sent = sentAt(req);
    status.handle(body.data, sent);
    asks.handle(body.data, sent);
    return reply.code(204).send();
  });

  // `claude-ask.sh` (09/05): the answer is a phone's decision, or 204 = the PC's prompt decides.
  app.post('/hooks/claude/ask', guard, async (req, reply) => {
    const body = ClaudeHookBody.safeParse(req.body);
    if (!body.success || body.data.hook_event_name !== 'PermissionRequest')
      return reply.code(400).send({ error: 'bad_request' });
    const { answer, cancel } = asks.wait(body.data, sentAt(req));
    reply.raw.on('close', cancel);
    if (reply.raw.destroyed) cancel();
    const output = await answer;
    return output ? reply.send(output) : reply.code(204).send();
  });
}
