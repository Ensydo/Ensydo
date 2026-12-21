import { describe, expect, it } from 'vitest';
import {
  CALENDAR_MAX_BYTES,
  CalendarFetchFailure,
  checkSize,
  fetchCalendarWith,
} from '@ensydo/kernel/calendar-fetch';
import type { CalendarHop, CalendarTransport } from '../src/types/calendar-fetch';
import { calendarContentHash } from '@ensydo/kernel';

type Answer = { status: number; headers?: Record<string, string>; body?: string } | Error;

/** A host answering in order; records what was asked */
function host(...answers: Answer[]) {
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const transport: CalendarTransport = async (url, headers) => {
    asked.push({ url, headers });
    const a = answers.shift();
    if (!a) throw new Error('nothing more');
    if (a instanceof Error) throw a;
    const lower = Object.fromEntries(
      Object.entries(a.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
    );
    return {
      status: a.status,
      header: (name) => lower[name.toLowerCase()],
      text: async () => a.body ?? '',
    } satisfies CalendarHop;
  };
  return { asked, transport };
}

const ICS = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR';

describe('fetchCalendarWith', () => {
  it('gives the calendar with its ETag and Last-Modified', async () => {
    const h = host({
      status: 200,
      headers: { ETag: '"v1"', 'Last-Modified': 'Thu, 03 Dec 2026 10:00:00 GMT' },
      body: ICS,
    });
    expect(await fetchCalendarWith(h.transport, 'https://cal.example/a.ics')).toEqual({
      status: 200,
      body: ICS,
      etag: '"v1"',
      lastModified: 'Thu, 03 Dec 2026 10:00:00 GMT',
    });
    expect(h.asked[0]!.headers).toMatchObject({ accept: expect.stringContaining('text/calendar') });
  });

  it('asks with what it has and passes a 304 on', async () => {
    const h = host({ status: 304, headers: { etag: '"v1"' } });
    const res = await fetchCalendarWith(h.transport, 'https://cal.example/a.ics', {
      etag: '"v1"',
      lastModified: 'Thu, 03 Dec 2026 10:00:00 GMT',
    });
    expect(res).toEqual({ status: 304, body: '', etag: '"v1"', lastModified: undefined });
    expect(h.asked[0]!.headers).toMatchObject({
      'if-none-match': '"v1"',
      'if-modified-since': 'Thu, 03 Dec 2026 10:00:00 GMT',
    });
  });

  it('reads webcal:// as https:// and turns credentials into Basic auth', async () => {
    const h = host({ status: 200, body: ICS });
    await fetchCalendarWith(h.transport, ' webcal://me:p%C3%A4ss@cal.example/a.ics ');
    expect(h.asked[0]!.url).toBe('https://cal.example/a.ics');
    expect(h.asked[0]!.headers.authorization).toBe('Basic bWU6cMOkc3M=');
  });

  it('refuses what isn’t an http(s) link', async () => {
    const h = host();
    for (const url of ['ftp://cal.example/a.ics', 'not a link', 'file:///etc/passwd'])
      expect(await fetchCalendarWith(h.transport, url)).toEqual({
        error: 'invalid_url',
        upstreamStatus: null,
      });
    expect(h.asked).toEqual([]);
  });

  it('follows up to 5 redirects, relative ones too', async () => {
    const h = host(
      { status: 301, headers: { location: '/b.ics' } },
      { status: 302, headers: { location: 'https://other.example/c.ics' } },
      { status: 200, body: ICS },
    );
    expect(await fetchCalendarWith(h.transport, 'https://cal.example/a.ics')).toMatchObject({
      status: 200,
    });
    expect(h.asked.map((a) => a.url)).toEqual([
      'https://cal.example/a.ics',
      'https://cal.example/b.ics',
      'https://other.example/c.ics',
    ]);
    const loop = host(
      ...Array.from({ length: 7 }, () => ({ status: 302, headers: { location: '/x' } })),
    );
    expect(await fetchCalendarWith(loop.transport, 'https://cal.example/a.ics')).toEqual({
      error: 'too_many_redirects',
      upstreamStatus: null,
    });
    expect(loop.asked).toHaveLength(6);
  });

  it('a redirect elsewhere than http(s), or nowhere, is the host’s error', async () => {
    for (const headers of [{}, { location: 'ftp://cal.example/a.ics' }] as Record<
      string,
      string
    >[]) {
      const h = host({ status: 302, headers });
      expect(await fetchCalendarWith(h.transport, 'https://cal.example/a.ics')).toEqual({
        error: 'upstream',
        upstreamStatus: 302,
      });
    }
  });

  it('passes the host’s refusals on with their status', async () => {
    for (const status of [404, 403, 429, 500]) {
      const h = host({ status, body: 'nope' });
      expect(await fetchCalendarWith(h.transport, 'https://cal.example/a.ics')).toEqual({
        error: 'upstream',
        upstreamStatus: status,
      });
    }
  });

  it('a transport’s failures as their codes, anything else as unreachable', async () => {
    const cases: [Answer, string][] = [
      [new CalendarFetchFailure('timeout'), 'timeout'],
      [new CalendarFetchFailure('too_large'), 'too_large'],
      [new Error('ECONNREFUSED 10.0.0.2'), 'unreachable'],
    ];
    for (const [a, error] of cases) {
      const h = host(a);
      expect(await fetchCalendarWith(h.transport, 'https://cal.example/a.ics')).toEqual({
        error,
        upstreamStatus: null,
      });
    }
  });

  it('times out over all redirects, not per request', async () => {
    let calls = 0;
    const slow: CalendarTransport = async () => {
      calls++;
      await new Promise<void>((r) => setTimeout(() => r(), 30));
      return { status: 302, header: () => '/again', text: async () => '' };
    };
    expect(await fetchCalendarWith(slow, 'https://cal.example/a.ics', {}, 50)).toEqual({
      error: 'timeout',
      upstreamStatus: null,
    });
    expect(calls).toBe(2);
  });
});

describe('checkSize', () => {
  it('lets a calendar up to 10 MB through, in UTF-8 bytes', () => {
    expect(checkSize('ä'.repeat(CALENDAR_MAX_BYTES / 2))).toHaveLength(CALENDAR_MAX_BYTES / 2);
    expect(() => checkSize('ä'.repeat(CALENDAR_MAX_BYTES / 2 + 1))).toThrow('too_large');
  });
});

describe('calendarContentHash', () => {
  const file = (stamp: string, title = 'Lunch') =>
    `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTAMP:${stamp}\r\nSUMMARY:${title}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

  it('is the same when only the DTSTAMPs changed (Google stamps every fetch)', async () => {
    expect(await calendarContentHash(file('20261204T100000Z'))).toBe(
      await calendarContentHash(file('20261204T110000Z')),
    );
  });

  it('changes with the content', async () => {
    expect(await calendarContentHash(file('20261204T100000Z'))).not.toBe(
      await calendarContentHash(file('20261204T100000Z', 'Brunch')),
    );
  });
});
