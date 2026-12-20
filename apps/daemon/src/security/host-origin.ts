import type { FastifyReply, FastifyRequest } from 'fastify';

/** The only Host values we answer to. Anything else (e.g. a DNS-rebinding name) gets 403. */
export function allowedHosts(port: number): Set<string> {
  return new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
}

export function allowedOrigins(port: number): Set<string> {
  return new Set([`http://localhost:${port}`, `http://127.0.0.1:${port}`]);
}

export interface RequestFacts {
  host: string | undefined;
  origin: string | undefined;
  method: string;
  isUpgrade: boolean;
}

/** Pure check, so it is trivially unit-testable. */
export function isAllowed(req: RequestFacts, port: number): boolean {
  if (!req.host || !allowedHosts(port).has(req.host.toLowerCase())) return false;
  const needsOriginCheck = req.isUpgrade || !['GET', 'HEAD'].includes(req.method);
  if (needsOriginCheck && req.origin !== undefined) {
    return allowedOrigins(port).has(req.origin.toLowerCase());
  }
  return true;
}

/** Fastify `onRequest` hook enforcing the Host/Origin allow-list. */
export function hostOriginGuard(port: number) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const h = request.headers;
    const facts: RequestFacts = {
      host: h.host,
      origin: h.origin,
      method: request.method,
      isUpgrade: (h.upgrade ?? '').toLowerCase() === 'websocket',
    };
    if (!isAllowed(facts, port)) {
      request.log.warn({ host: facts.host, origin: facts.origin }, 'rejected by host/origin guard');
      return reply.code(403).type('text/plain').send('Forbidden');
    }
  };
}
