import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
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

export function registerClaudeHook(
  app: FastifyInstance,
  token: string,
  status: ClaudeStatus,
  asks: ClaudeAsks,
) {
  app.post(
    '/hooks/claude',
    {
      bodyLimit: HOOK_BODY_LIMIT,
      // Checked before the body is read, so an unauthenticated client can't make us parse it.
      onRequest: async (req, reply) => {
        if (!tokenMatches(req.headers[HOOK_HEADER], token)) {
          return reply.code(401).send({ error: 'unauthorized' });
        }
      },
    },
    async (req, reply) => {
      const body = ClaudeHookBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: 'bad_request' });
      // Events we don't track get the same answer: the hook has nothing to do differently.
      const header = Number(req.headers[HOOK_SENT_HEADER]);
      const sent = Number.isSafeInteger(header) && header > 0 ? header : undefined;
      status.handle(body.data, sent);
      asks.handle(body.data, sent);
      return reply.code(204).send();
    },
  );
}
