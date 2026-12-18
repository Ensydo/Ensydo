/**
 * What the server fetches for the clients (black box): external calendars and link titles. Both
 * need a login, refuse the server's own network and answer with error codes only. A calendar
 * comes from the stack's Mailpit, which the suite's server may reach (CALENDAR_ALLOW_HOSTS):
 * a mail's source with a calendar in it. Link titles allow no private host at all, so their
 * pages stay in the in-process tests.
 */
import { describe, expect, it } from 'vitest';
import { Client, loggedIn, MAILPIT } from './client';

/** Mailpit as the server reaches it (the stack's service name). */
const MAILPIT_FOR_SERVER = process.env.API_SERVER_MAILPIT_URL ?? 'http://mailpit:8025';

const ICS =
  'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:1\r\nEND:VEVENT\r\nEND:VCALENDAR';

/** A mail whose text is `text`, through Mailpit's send API; its source's link for the server. */
async function mailed(text: string): Promise<string> {
  const res = await fetch(`${MAILPIT}/api/v1/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      From: { Email: 'calendar@example.test' },
      To: [{ Email: 'calendar@example.test' }],
      Subject: 'calendar',
      Text: text,
    }),
  });
  expect(res.status).toBe(200);
  const { ID } = (await res.json()) as { ID: string };
  return `${MAILPIT_FOR_SERVER}/api/v1/message/${ID}/raw`;
}

describe('calendar fetch', () => {
  it('needs a login', async () => {
    const res = await new Client().json('/api/calendar/fetch', 'POST', {
      url: 'https://example.com/a.ics',
    });
    expect(res.status).toBe(401);
  });

  it('passes a calendar from a host the server allows', async () => {
    const c = await loggedIn('calendar');
    const res = await c.json('/api/calendar/fetch', 'POST', { url: await mailed(ICS) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: number; body: string };
    expect(body.status).toBe(200);
    expect(body.body).toContain(ICS);
    // A webcal link is https, which Mailpit doesn't speak.
    const webcal = (await mailed(ICS)).replace(/^http:/, 'webcal:');
    const tls = await c.json('/api/calendar/fetch', 'POST', { url: webcal });
    expect(tls.status).toBe(422);
    expect(await tls.json()).toEqual({ error: 'unreachable', upstreamStatus: null });
  });

  it('passes only calendars, and says what the host answered', async () => {
    const c = await loggedIn('calendar-pages');
    const page = await c.json('/api/calendar/fetch', 'POST', { url: await mailed('a page') });
    expect(page.status).toBe(422);
    expect(await page.json()).toEqual({ error: 'not_calendar', upstreamStatus: null });
    const missing = await c.json('/api/calendar/fetch', 'POST', {
      url: `${MAILPIT_FOR_SERVER}/api/v1/message/no-such-id/raw`,
    });
    expect(missing.status).toBe(422);
    expect(await missing.json()).toEqual({ error: 'upstream', upstreamStatus: 404 });
  });

  it('refuses private addresses, other schemes and bodies outside its schema', async () => {
    const c = await loggedIn('calendar-refused');
    for (const url of ['http://10.0.0.1/x.ics', 'http://127.0.0.1:1/x.ics', 'http://[::1]/x.ics']) {
      const res = await c.json('/api/calendar/fetch', 'POST', { url });
      expect(res.status, url).toBe(400);
      expect(await res.json()).toEqual({ error: 'blocked', upstreamStatus: null });
    }
    for (const url of ['file:///etc/passwd', 'not a url']) {
      const res = await c.json('/api/calendar/fetch', 'POST', { url });
      expect(res.status, url).toBe(400);
      expect(await res.json()).toEqual({ error: 'invalid_url', upstreamStatus: null });
    }
    for (const bad of [
      {},
      { url: 1 },
      { url: 'x'.repeat(4097) },
      { url: 'https://example.com/a.ics', etag: null },
      { url: 'https://example.com/a.ics', etag: 'x'.repeat(513) },
      { url: 'https://example.com/a.ics', lastModified: 'x'.repeat(129) },
    ])
      expect((await c.json('/api/calendar/fetch', 'POST', bad)).status).toBe(400);
  });
});

describe('link titles', () => {
  it('need a login', async () => {
    const res = await new Client().json('/api/link-title', 'POST', { url: 'https://example.com' });
    expect(res.status).toBe(401);
  });

  it('never reach the server’s own network, and answer with an error code only', async () => {
    const c = await loggedIn('link-title');
    // Not even the hosts calendars may reach.
    for (const url of [MAILPIT_FOR_SERVER, 'http://169.254.169.254/latest/meta-data/']) {
      const res = await c.json('/api/link-title', 'POST', { url });
      expect(res.status, url).toBe(400);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.json()).toEqual({ error: 'blocked' });
    }
    const bad = await c.json('/api/link-title', 'POST', { url: 'file:///etc/passwd' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'invalid_url' });
    expect((await c.json('/api/link-title', 'POST', { url: 'x'.repeat(5000) })).status).toBe(400);
    expect((await c.json('/api/link-title', 'POST', {})).status).toBe(400);
  });
});
