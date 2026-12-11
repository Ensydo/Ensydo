import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { knownHosts } from '../src/origin';

const app = (appUrl: string | undefined, others: string[] = []) =>
  new Hono()
    .use(knownHosts(appUrl ? new URL(appUrl) : undefined, others))
    .get('*', (c) => c.text('ok'));
const status = async (a: Hono, host: string, path = '/', extra: Record<string, string> = {}) =>
  (await a.request(`http://${host}${path}`, { headers: { host, ...extra } })).status;

describe('knownHosts (only APP_URL answers)', () => {
  const a = app('https://app.example.com', ['https://alt.example.com:8443']);

  it('answers 404 on a foreign host', async () => {
    expect(await status(a, 'fn-abc.functions.cloud.example')).toBe(404);
    expect(await status(a, 'app.example.com.evil.test', '/api/instance')).toBe(404);
    expect(await status(a, '203.0.113.7:8787')).toBe(404);
  });

  it("serves APP_URL's host, any case, and PASSKEY_ORIGINS' hosts", async () => {
    expect(await status(a, 'app.example.com')).toBe(200);
    expect(await status(a, 'APP.Example.com')).toBe(200);
    expect(await status(a, 'alt.example.com:8443')).toBe(200);
    expect(await status(a, 'alt.example.com')).toBe(404);
  });

  it('accepts written-out default ports and a trailing dot, not other IPv6 hosts', async () => {
    expect(await status(a, 'app.example.com:443')).toBe(200);
    expect(await status(a, 'app.example.com.')).toBe(200);
    expect(await status(a, 'app.example.com:8443')).toBe(404);
    expect(await status(a, '[2001:db8::1]:8787')).toBe(404);
    expect(await status(app('http://app.example.com'), 'app.example.com:80')).toBe(200);
  });

  it('reads the Host header, not the request URL', async () => {
    const res = await a.request('http://app.example.com/', {
      headers: { host: 'raw.cloud.example' },
    });
    expect(res.status).toBe(404);
  });

  it('serves localhost, 127.0.0.1 and ::1 on any port', async () => {
    for (const host of ['localhost', 'localhost:8787', '127.0.0.1:9400', '[::1]:8787'])
      expect(await status(a, host)).toBe(200);
  });

  it('ignores X-Forwarded-Host', async () => {
    expect(
      await status(a, 'raw.cloud.example', '/', { 'x-forwarded-host': 'app.example.com' }),
    ).toBe(404);
  });

  it('keeps /api/health open on any host', async () => {
    expect(await status(a, 'raw.cloud.example', '/api/health')).toBe(200);
  });

  it('checks nothing without APP_URL', async () => {
    expect(await status(app(undefined), 'anything.test')).toBe(200);
  });
});
