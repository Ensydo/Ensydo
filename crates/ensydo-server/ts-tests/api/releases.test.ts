/**
 * The Android app's releases (black box). The suite's server has no release repo
 * (ANDROID_RELEASES=off in compose.yaml), so every route answers 404 `not_found`; the lists
 * and downloads from a repo are in the in-process tests (test/releases.test.ts, and the Rust
 * server's tests/releases.rs).
 */
import { describe, expect, it } from 'vitest';
import { Client } from './client';

describe('android releases without a repo', () => {
  it.each([
    '/api/app/releases',
    '/api/app/latest',
    '/api/app/latest.apk',
    '/api/app/latest/linux',
    '/api/app/latest/windows',
    '/api/app/latest/wear',
    '/api/app/download/android-10/ensydo-0.510.0-abcdef1-play.apk',
    // A name that doesn't decode is still a name (Hono keeps it as it came).
    '/api/app/download/android-5/%FF.apk',
  ])('%s: 404 not_found, no login needed', async (path) => {
    const res = await new Client().request(path);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });

  it('has no route for other platforms', async () => {
    const res = await new Client().request('/api/app/latest/mac');
    // No route: the served app's catch-all for /api/* answers (static.ts).
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ error: 'not_found' });
  });
});
