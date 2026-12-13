import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchCalendar, isBlockedAddress, MAX_CALENDAR_BYTES } from '../src/calendar';
import { Client, setupApp } from './helpers';

const { app } = setupApp();

const ICS =
  'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:1\r\nSUMMARY:Standup\r\nDTSTART:20261019T070000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';

let server: Server;
let base: string;
const seen: Record<string, string | undefined>[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({ path: req.url, auth: req.headers.authorization });
    switch (req.url) {
      case '/cal.ics':
        if (req.headers['if-none-match'] === '"v1"') return res.writeHead(304).end();
        return res.writeHead(200, { 'content-type': 'text/calendar', etag: '"v1"' }).end(ICS);
      case '/gzip.ics':
        return res
          .writeHead(200, { 'content-type': 'text/calendar', 'content-encoding': 'gzip' })
          .end(gzipSync(ICS));
      case '/moved':
        return res.writeHead(302, { location: '/cal.ics' }).end();
      case '/loop':
        return res.writeHead(302, { location: '/loop' }).end();
      case '/to-private':
        return res.writeHead(302, { location: 'http://10.1.2.3/x.ics' }).end();
      case '/page.html':
        return res.writeHead(200, { 'content-type': 'text/html' }).end('<html>a page</html>');
      case '/disguised.ics':
        // A page that says it's a calendar is still a page.
        return res.writeHead(200, { 'content-type': 'text/calendar' }).end('{"a":"json"}');
      case '/junk-first.ics':
        // A warning before the calendar (some servers print one): the apps read it, so it passes.
        return res
          .writeHead(200, { 'content-type': 'text/plain' })
          .end(`\uFEFFWarning: something\r\n${ICS}`);
      case '/huge.ics':
        res.writeHead(200, { 'content-type': 'text/calendar' });
        res.write(Buffer.alloc(MAX_CALENDAR_BYTES, 'a'));
        return res.end('more');
      default:
        return res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const allow = { allowHosts: ['localhost'] };

describe('fetching calendars', () => {
  it('passes a calendar through, with its ETag, and answers 304 when unchanged', async () => {
    const first = await fetchCalendar(`${base}/cal.ics`, allow);
    expect(first).toMatchObject({ status: 200, body: ICS, etag: '"v1"' });
    expect(await fetchCalendar(`${base}/cal.ics`, { ...allow, etag: '"v1"' })).toMatchObject({
      status: 304,
      body: '',
    });
  });

  it('decompresses, follows redirects and turns webcal and credentials into https and Basic auth', async () => {
    expect((await fetchCalendar(`${base}/gzip.ics`, allow)).body).toBe(ICS);
    expect((await fetchCalendar(`${base}/moved`, allow)).body).toBe(ICS);
    await expect(fetchCalendar(`${base}/loop`, allow)).rejects.toMatchObject({
      code: 'too_many_redirects',
    });
    const withAuth = base.replace('http://', 'http://ann:s%40cret@');
    await fetchCalendar(`${withAuth}/cal.ics`, allow);
    expect(seen.at(-1)?.auth).toBe(`Basic ${Buffer.from('ann:s@cret').toString('base64')}`);
    // webcal:// is https://, which this plain server doesn't speak.
    await expect(
      fetchCalendar(base.replace('http://', 'webcal://') + '/cal.ics', allow),
    ).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('passes on only calendars, whatever the content type says, never another page', async () => {
    for (const path of ['/page.html', '/disguised.ics'])
      await expect(fetchCalendar(`${base}${path}`, allow)).rejects.toMatchObject({
        code: 'not_calendar',
      });
    expect((await fetchCalendar(`${base}/junk-first.ics`, allow)).body).toContain(ICS);
  });

  it('refuses private addresses, other schemes and calendars that are too large', async () => {
    await expect(fetchCalendar(`${base}/cal.ics`)).rejects.toMatchObject({ code: 'blocked' });
    await expect(fetchCalendar('http://127.0.0.1:1/x.ics')).rejects.toMatchObject({
      code: 'blocked',
    });
    await expect(fetchCalendar('http://[::1]:1/x.ics')).rejects.toMatchObject({ code: 'blocked' });
    await expect(fetchCalendar(`${base}/to-private`, allow)).rejects.toMatchObject({
      code: 'blocked',
    });
    await expect(fetchCalendar('file:///etc/passwd')).rejects.toMatchObject({
      code: 'invalid_url',
    });
    await expect(fetchCalendar('not a url')).rejects.toMatchObject({ code: 'invalid_url' });
    await expect(fetchCalendar(`${base}/huge.ics`, allow)).rejects.toMatchObject({
      code: 'too_large',
    });
    await expect(fetchCalendar(`${base}/nope.ics`, allow)).rejects.toMatchObject({
      code: 'upstream',
      upstreamStatus: 404,
    });
    for (const ip of [
      '10.0.0.1',
      '192.168.7.25',
      '169.254.169.254',
      '::ffff:127.0.0.1',
      'fd00::1',
      '0.0.0.0',
      // IPv6 forms of IPv4 addresses: IPv4-compatible, 6to4
      '::7f00:1',
      '2002:7f00:1::',
    ])
      expect(isBlockedAddress(ip), ip).toBe(true);
    for (const ip of ['1.1.1.1', '142.250.185.78', '2a00:1450:4001::200e'])
      expect(isBlockedAddress(ip), ip).toBe(false);
  });

  it('needs a login and answers with error codes only', async () => {
    const anon = new Client(app);
    expect(
      (await anon.json('/api/calendar/fetch', 'POST', { url: `${base}/cal.ics` })).status,
    ).toBe(401);
    const c = new Client(app);
    await c.login(`user-${randomUUID()}`);
    const ok = await c.json('/api/calendar/fetch', 'POST', { url: `${base}/cal.ics` });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ status: 200, body: ICS, etag: '"v1"' });
    const bad = await c.json('/api/calendar/fetch', 'POST', { url: 'http://10.0.0.1/x.ics' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'blocked', upstreamStatus: null });
    const missing = await c.json('/api/calendar/fetch', 'POST', { url: `${base}/nope.ics` });
    expect(missing.status).toBe(422);
    expect(await missing.json()).toEqual({ error: 'upstream', upstreamStatus: 404 });
    const page = await c.json('/api/calendar/fetch', 'POST', { url: `${base}/page.html` });
    expect(page.status).toBe(422);
    expect(await page.json()).toEqual({ error: 'not_calendar', upstreamStatus: null });
  });
});
