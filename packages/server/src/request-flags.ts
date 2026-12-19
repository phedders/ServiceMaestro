import type { FastifyRequest } from "fastify";

type FlaggedRequest = FastifyRequest & { smInsecureCookie?: boolean };

/** A plain-HTTP dedicated listener must be able to set a usable session cookie. */
export function markInsecureCookieRequest(request: FastifyRequest): void {
  (request as FlaggedRequest).smInsecureCookie = true;
}

export function insecureCookieRequest(request: FastifyRequest): boolean {
  return (request as FlaggedRequest).smInsecureCookie === true;
}
