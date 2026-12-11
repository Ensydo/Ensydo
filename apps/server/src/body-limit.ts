import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createMiddleware } from 'hono/factory';
import { matchedRoutes } from 'hono/route';
import type { RouterRoute } from 'hono/types';

/**
 * Every request body is capped, whatever the route: `c.req.json()` and `parseBody()` buffer the
 * whole body before a schema looks at it, and @hono/node-server sets no limit of its own, so a
 * few multi-GB POSTs to a sign-in route took the server's memory (deep review 01#5).
 * A route that needs more says so where it's declared, with `largeBody` or `streamedBody`;
 * test/body-limit.test.ts walks every route.
 */
export const DEFAULT_BODY_LIMIT = 64 * 1024;

const OWN = Symbol('own body limit');
type Marked = MiddlewareHandler & { [OWN]?: number | 'stream' };

/** A route's own limit above DEFAULT_BODY_LIMIT: the default then leaves the route alone. */
export function largeBody(maxSize: number): MiddlewareHandler {
  return Object.assign(bodyLimit({ maxSize }), { [OWN]: maxSize });
}

/** A route that streams its body and stops it at a size of its own (attachments). */
export const streamedBody: MiddlewareHandler = Object.assign(
  async (_c: Context, next: () => Promise<void>) => next(),
  { [OWN]: 'stream' as const },
);

/** The limit a handler declares (largeBody, streamedBody), if it's one of them. */
export const declaredBodyLimit = (handler: unknown): number | 'stream' | undefined =>
  (handler as Marked)[OWN];

const fallback = bodyLimit({ maxSize: DEFAULT_BODY_LIMIT });

/**
 * DEFAULT_BODY_LIMIT for every route of `routes()` (the API app's, read at the first request, once
 * they're all in) that didn't declare its own. Found by method and path, not by the handlers the
 * request matched: in the app that serves the API beside the web app (withStatic, on every
 * server), Hono wraps the API's handlers in its error handler, their marks were gone, and every
 * body over 64 KiB was refused, attachments and pushes too.
 */
export function defaultBodyLimit(routes: () => readonly RouterRoute[]): MiddlewareHandler {
  let own: Set<string> | undefined;
  const key = (r: { method: string; path: string }) => `${r.method} ${r.path}`;
  return createMiddleware(async (c, next) => {
    own ??= new Set(
      routes()
        .filter((r) => declaredBodyLimit(r.handler) !== undefined)
        .map(key),
    );
    if (matchedRoutes(c).some((r) => own!.has(key(r)))) return next();
    return fallback(c, next);
  });
}
