import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WIRE_TYPE } from '@ensydo/core/wire';
import type { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BODY_LIMIT, declaredBodyLimit } from '../src/body-limit';
import { withStatic } from '../src/static';
import { TEST_APP_URL } from './env';
import { Client, setupApp } from './helpers';

/*
 * Every request body is capped (deep review 01#5): unauthenticated routes buffered
 * whatever they were sent before their schema ran. Walks every route that takes a body, so a new
 * one is covered without anyone remembering it.
 */

const { app } = setupApp();

/** Every route that takes a body, once per method and path, with the limit it declares. */
const routes = new Map<string, number | 'stream' | undefined>();
for (const r of app.routes) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method)) continue;
  const key = `${r.method} ${r.path}`;
  routes.set(key, routes.get(key) ?? declaredBodyLimit(r.handler));
}

/** A path for the route, with a UUID for every parameter (telemetry: a signal it takes). */
const concrete = (path: string) =>
  path.replace(/:([A-Za-z]+)/g, (_, name) => (name === 'signal' ? 'traces' : randomUUID()));

/** A body of `size` bytes, streamed (no content-length: the limit has to count). */
function streamed(size: number) {
  const chunk = new Uint8Array(16 * 1024).fill(0x20);
  let left = size;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (left <= 0) return controller.close();
      const part = chunk.subarray(0, Math.min(chunk.length, left));
      left -= part.length;
      controller.enqueue(part);
    },
  });
}

function send(route: string, size: number, headers: Record<string, string> = {}) {
  const [method, path] = route.split(' ') as [string, string];
  return app.request(new URL(concrete(path), TEST_APP_URL).href, {
    method,
    body: streamed(size),
    headers: { 'content-type': 'application/json', ...headers },
    duplex: 'half',
  } as RequestInit);
}

describe('request body limits', () => {
  it('refuses a body over the default on every route that declares nothing larger', async () => {
    const open: string[] = [];
    for (const [route, own] of routes) {
      if (own !== undefined) continue;
      // No session, no cookie: the sign-in routes of the finding are among these.
      const res = await send(route, DEFAULT_BODY_LIMIT + 1);
      if (res.status !== 413) open.push(`${route} → ${res.status}`);
    }
    expect(routes.size).toBeGreaterThan(40);
    expect(open).toEqual([]);
    for (const route of ['POST /api/auth/invitation', 'POST /api/auth/app-token'])
      expect(routes.has(route), route).toBe(true);
    // A body within the limit gets through to the route.
    expect((await send('POST /api/auth/app-token', DEFAULT_BODY_LIMIT)).status).toBe(400);
  });

  it('only sync, files, reminders, telemetry, account deletion and feedback take more, each capped', async () => {
    const own = [...routes].filter(([, limit]) => limit !== undefined);
    expect(Object.fromEntries(own)).toEqual({
      'POST /api/sync/pull': 1024 * 1024,
      'POST /api/sync/forget': 1024 * 1024,
      'POST /api/sync/push': expect.any(Number),
      'PUT /api/spaces/:space/files/:id': 'stream',
      'PUT /api/reminders': 512 * 1024,
      'POST /api/telemetry/v1/:signal': 512 * 1024,
      'POST /api/me/delete': 128 * 1024,
      // A screenshot of 2 MB, as base64
      'POST /api/feedback': 3 * 1024 * 1024,
      'POST /api/feedback/threads/:id': 3 * 1024 * 1024,
    });
    // More than the default gets past it; over its own limit is refused (signed in: the route's
    // limit comes after the session check).
    const c = new Client(app);
    await c.login(`body-${randomUUID().slice(0, 8)}`);
    for (const [route, limit] of own) {
      if (limit === 'stream') continue;
      const headers = {
        cookie: c.jar.header,
        origin: TEST_APP_URL,
        ...(route.includes('/sync/') ? { 'content-type': WIRE_TYPE } : {}),
      };
      expect((await send(route, DEFAULT_BODY_LIMIT + 1, headers)).status, route).not.toBe(413);
      expect((await send(route, limit! + 1, headers)).status, route).toBe(413);
    }
  });

  it('hold with the app served beside the web app (withStatic), as on every server', async () => {
    // Behind withStatic, Hono wraps the API's handlers: the routes' own limits weren't found and
    // every body over 64 KiB was refused, attachments and pushes included.
    const dir = mkdtempSync(join(tmpdir(), 'ensydo-static-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html>app');
    const served = withStatic(app as unknown as Hono, dir);
    const big = 100 * 1024;
    const post = (route: string, headers: Record<string, string> = {}) => {
      const [method, path] = route.split(' ') as [string, string];
      return served.request(new URL(concrete(path), TEST_APP_URL).href, {
        method,
        body: new Uint8Array(big),
        // As browsers send it: the limit answers before reading.
        headers: { 'content-length': String(big), ...headers },
      });
    };
    // Past the size check, without a session: 401.
    const file = await post('PUT /api/spaces/:space/files/:id', {
      'content-type': 'application/octet-stream',
    });
    expect(file.status).toBe(401);
    expect((await post('POST /api/sync/push', { 'content-type': WIRE_TYPE })).status).toBe(401);
    // A route that takes no more is still refused.
    const logout = await post('POST /api/auth/logout', { 'content-type': 'application/json' });
    expect(logout.status).toBe(413);
  });
});
