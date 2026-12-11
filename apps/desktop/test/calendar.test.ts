import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchCalendar } from '../src/calendar';

const ICS = 'BEGIN:VCALENDAR\r\nX-WR-CALNAME:Zuhause\r\nEND:VCALENDAR\r\n';
const MAX = 10 * 1024 * 1024;

// A calendar host on this machine: on 127.0.0.1, which the server would refuse, the app fetches
// (a calendar on the user's own network).
let base = '';
const seen: http.IncomingHttpHeaders[] = [];
const server = http.createServer((req, res) => {
  seen.push(req.headers);
  const path = req.url ?? '/';
  if (path === '/plain.ics') {
    if (req.headers['if-none-match'] === '"v1"') return res.writeHead(304).end();
    res.writeHead(200, { 'content-type': 'text/calendar', etag: '"v1"' }).end(ICS);
  } else if (path === '/gzip.ics') {
    res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(ICS));
  } else if (path.startsWith('/hop/')) {
    const n = Number(path.slice(5));
    if (n === 0) return res.writeHead(200).end(ICS);
    res.writeHead(302, { location: `/hop/${n - 1}` }).end();
  } else if (path === '/big-declared.ics') {
    res.writeHead(200, { 'content-length': String(MAX + 1) });
    res.write('x');
    // Never ends: the declared length alone refuses it.
  } else if (path === '/big.ics') {
    res.writeHead(200);
    const chunk = Buffer.alloc(1024 * 1024, 'x');
    for (let i = 0; i < 11; i++) res.write(chunk);
    res.end();
  } else if (path === '/slow.ics') {
    res.writeHead(200);
    res.write('BEGIN:VCALENDAR');
    // Never ends.
  } else if (path === '/auth.ics') {
    res.writeHead(200).end(req.headers.authorization ?? '');
  } else res.writeHead(404).end();
});

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe('calendars fetched by the desktop app (T4DvURTL)', () => {
  it('fetches a calendar on the local network, with its ETag, and passes a 304 on', async () => {
    expect(await fetchCalendar(`${base}/plain.ics`, {})).toEqual({
      status: 200,
      body: ICS,
      etag: '"v1"',
      lastModified: undefined,
    });
    expect(await fetchCalendar(`${base}/plain.ics`, { etag: '"v1"' })).toMatchObject({
      status: 304,
    });
    expect(seen.at(-1)!['user-agent']).toMatch(/^ensydo-calendar/);
  });

  it('decompresses gzip', async () => {
    expect(await fetchCalendar(`${base}/gzip.ics`, {})).toMatchObject({ status: 200, body: ICS });
  });

  it('follows 5 redirects, not 6', async () => {
    expect(await fetchCalendar(`${base}/hop/5`, {})).toMatchObject({ status: 200, body: ICS });
    expect(await fetchCalendar(`${base}/hop/6`, {})).toEqual({
      error: 'too_many_redirects',
      upstreamStatus: null,
    });
  });

  it('refuses more than 10 MB, declared or not', async () => {
    for (const path of ['/big-declared.ics', '/big.ics'])
      expect(await fetchCalendar(`${base}${path}`, {})).toEqual({
        error: 'too_large',
        upstreamStatus: null,
      });
  });

  it('gives up after the time limit', async () => {
    expect(await fetchCalendar(`${base}/slow.ics`, {}, 300)).toEqual({
      error: 'timeout',
      upstreamStatus: null,
    });
  });

  it('says what the host said, or that it’s unreachable', async () => {
    expect(await fetchCalendar(`${base}/none.ics`, {})).toEqual({
      error: 'upstream',
      upstreamStatus: 404,
    });
    expect(await fetchCalendar('http://127.0.0.1:1/a.ics', {})).toEqual({
      error: 'unreachable',
      upstreamStatus: null,
    });
  });

  it('sends a link’s credentials as Basic auth', async () => {
    const res = await fetchCalendar(`${base.replace('//', '//me:secret@')}/auth.ics`, {});
    expect(res).toMatchObject({ body: `Basic ${Buffer.from('me:secret').toString('base64')}` });
  });

  it('refuses what the page sends that isn’t a link, and drops odd validators', async () => {
    expect(await fetchCalendar(42, {})).toEqual({ error: 'invalid_url', upstreamStatus: null });
    expect(await fetchCalendar('x'.repeat(5000), {})).toEqual({
      error: 'invalid_url',
      upstreamStatus: null,
    });
    await fetchCalendar(`${base}/plain.ics`, { etag: 7, lastModified: 'x'.repeat(200) });
    expect(seen.at(-1)!['if-none-match']).toBeUndefined();
    expect(seen.at(-1)!['if-modified-since']).toBeUndefined();
  });
});
