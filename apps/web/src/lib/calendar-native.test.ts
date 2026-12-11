import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Capacitor's native HTTP: answers in order, one per call */
const t = vi.hoisted(() => ({
  answers: [] as unknown[],
  asked: [] as Record<string, unknown>[],
}));
vi.mock('@capacitor/core', () => ({
  CapacitorHttp: {
    get: async (options: Record<string, unknown>) => {
      t.asked.push(options);
      const a = t.answers.shift();
      if (a instanceof Error) throw a;
      if (a === 'hang') return new Promise(() => {});
      return a;
    },
  },
}));
const { nativeFetchCalendar } = await import('./calendar-native');

const ICS = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR';

beforeEach(() => {
  t.answers = [];
  t.asked = [];
});

describe('the Android app’s calendar fetch (T4DvURTL)', () => {
  it('fetches natively, redirects one at a time, headers in any case', async () => {
    t.answers.push(
      { status: 301, headers: { Location: 'https://other.example/b.ics' }, data: '' },
      { status: 200, headers: { ETag: '"v2"' }, data: ICS },
    );
    expect(await nativeFetchCalendar('webcal://cal.example/a.ics', { etag: '"v1"' })).toEqual({
      status: 200,
      body: ICS,
      etag: '"v2"',
      lastModified: undefined,
    });
    expect(t.asked.map((o) => o.url)).toEqual([
      'https://cal.example/a.ics',
      'https://other.example/b.ics',
    ]);
    expect(t.asked[0]).toMatchObject({
      disableRedirects: true,
      responseType: 'text',
      headers: { 'if-none-match': '"v1"' },
    });
  });

  it('a failure is a code, never thrown (and never retried through the server)', async () => {
    t.answers.push(new Error('java.net.UnknownHostException: cal.example'));
    expect(await nativeFetchCalendar('https://cal.example/a.ics')).toEqual({
      error: 'unreachable',
      upstreamStatus: null,
    });
    t.answers.push({ status: 429, headers: {}, data: '' });
    expect(await nativeFetchCalendar('https://cal.example/a.ics')).toEqual({
      error: 'upstream',
      upstreamStatus: 429,
    });
  });

  it('gives up after 20 s even when the native side doesn’t', async () => {
    vi.useFakeTimers();
    try {
      t.answers.push('hang');
      const res = nativeFetchCalendar('https://cal.example/a.ics');
      await vi.advanceTimersByTimeAsync(20_001);
      expect(await res).toEqual({ error: 'timeout', upstreamStatus: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it('what isn’t text isn’t a calendar', async () => {
    t.answers.push({ status: 200, headers: {}, data: { json: true } });
    expect(await nativeFetchCalendar('https://cal.example/a.ics')).toMatchObject({ body: '' });
  });
});
