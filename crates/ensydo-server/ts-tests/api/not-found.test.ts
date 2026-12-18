/**
 * An API path or method no route has (black box): the served app's catch-all for `/api/*`
 * (static.ts) answers it, as JSON that no cache keeps.
 */
import { describe, expect, it } from 'vitest';
import { BASE, Client } from './client';

describe('no route', () => {
  it('is a JSON 404 under /api, for any method', async () => {
    const c = new Client();
    for (const [method, path] of [
      ['GET', '/api/nothing-here'],
      ['GET', '/api/'],
      ['POST', '/api/nothing/here'],
      // A known path with a method it doesn't take.
      ['DELETE', '/api/health'],
    ] as const) {
      const res = await c.request(path, { method, headers: { origin: BASE } });
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(res.headers.get('cache-control'), `${method} ${path}`).toBe('no-store');
      expect(await res.json(), `${method} ${path}`).toEqual({ error: 'not_found' });
    }
  });
});
