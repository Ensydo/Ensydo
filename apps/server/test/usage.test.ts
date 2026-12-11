import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_ORIGIN, createApp } from '../src/app';
import { connect } from '../src/db';
import { startStatsReport } from '../src/funnel';
import { startUsageSweep, sweepUsage, usageCounts } from '../src/usage';
import { testConfig } from './env';
import { Client, signUp } from './helpers';

// Anonymous usage statistics (pYYOGHqD): a device's random ID and named events, nothing else.
const sql = connect(testConfig.databaseUrl);
afterAll(() => sql.end());
beforeEach(async () => {
  await sql`delete from usage_events`;
});

const app = createApp({ config: testConfig, sql });
const off = createApp({ config: { ...testConfig, usageStats: false }, sql });

const day = (back = 0) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
const post = (body: unknown, to = app, headers: Record<string, string> = {}) =>
  to.request('http://app.test/api/usage', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: APP_ORIGIN, ...headers },
    body: JSON.stringify(body),
  });
const rows = () =>
  sql<{ day: string; device: string; event: string; platform: string }[]>`
    select to_char(day, 'YYYY-MM-DD') as day, device::text, event, platform
    from usage_events order by day, event`;

describe('POST /api/usage', () => {
  it('stores the device, its platform and the events per day, once each', async () => {
    const device = randomUUID();
    const report = {
      device,
      platform: 'android',
      days: [
        { day: day(1), events: ['active', 'calendar'] },
        { day: day(0), events: ['active', 'active', 'search_meaning'] },
      ],
    };
    expect((await post(report)).status).toBe(204);
    // Sent again (a retry): nothing doubles.
    expect((await post(report)).status).toBe(204);
    expect(await rows()).toEqual([
      { day: day(1), device, event: 'active', platform: 'android' },
      { day: day(1), device, event: 'calendar', platform: 'android' },
      { day: day(0), device, event: 'active', platform: 'android' },
      { day: day(0), device, event: 'search_meaning', platform: 'android' },
    ]);
    expect(await usageCounts(sql)).toContainEqual({
      day: day(0),
      event: 'active',
      platform: 'android',
      devices: 1,
    });
  });

  it('is never tied to an account, even when a signed-in session sends it', async () => {
    const c = new Client(app);
    const email = `usage-${randomUUID()}@example.com`;
    expect((await signUp(c, { email, password: 'correct horse battery' })).ok).toBe(true);
    const device = randomUUID();
    const res = await c.json('/api/usage', 'POST', {
      device,
      platform: 'web',
      days: [{ day: day(0), events: ['active'] }],
    });
    expect(res.status).toBe(204);
    const { id } = (await (await c.request('/api/me')).json()) as { id: string };
    // The table has no column that could hold one, and the row holds only what was sent.
    const columns = await sql<{ column_name: string }[]>`
      select column_name from information_schema.columns
      where table_schema = current_schema() and table_name = 'usage_events' order by column_name`;
    expect(columns.map((c) => c.column_name)).toEqual(['day', 'device', 'event', 'platform']);
    expect(JSON.stringify(await rows())).not.toContain(id);
  });

  it('refuses anything beyond the schema: other fields, unknown events, old or future days', async () => {
    const ok = {
      device: randomUUID(),
      platform: 'web',
      days: [{ day: day(0), events: ['active'] }],
    };
    for (const bad of [
      { ...ok, account: 'x' },
      { ...ok, device: 'not-a-uuid' },
      { ...ok, platform: 'ios' },
      { ...ok, days: [{ day: day(0), events: ['typed: buy milk'] }] },
      { ...ok, days: [{ day: day(0), events: ['active'], title: 'milk' }] },
      { ...ok, days: [{ day: day(9), events: ['active'] }] },
      { ...ok, days: [{ day: day(-2), events: ['active'] }] },
      { ...ok, days: [{ day: '2026-02-31', events: ['active'] }] },
      { ...ok, days: [] },
    ])
      expect((await post(bad)).status, JSON.stringify(bad)).toBe(400);
    expect(await rows()).toEqual([]);
  });

  it('is off unless the server takes usage statistics (USAGE_STATS)', async () => {
    const res = await post(
      { device: randomUUID(), platform: 'web', days: [{ day: day(0), events: ['active'] }] },
      off,
    );
    expect(res.status).toBe(404);
    expect(await rows()).toEqual([]);
  });

  it('limits how often one address sends', async () => {
    // Its own app: the limit counts per instance.
    const limited = createApp({ config: testConfig, sql });
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) {
      const res = await post(
        { device: randomUUID(), platform: 'web', days: [{ day: day(0), events: ['active'] }] },
        limited,
      );
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 30).every((s) => s === 204)).toBe(true);
    expect(statuses[30]).toBe(429);
  });
});

describe('sweepUsage', () => {
  it('keeps 30 days', async () => {
    const device = randomUUID();
    await sql`insert into usage_events (day, device, event, platform) values
      (current_date - 30, ${device}, 'active', 'web'),
      (current_date - 31, ${device}, 'active', 'web')`;
    expect(await sweepUsage(sql)).toBe(1);
    expect((await rows()).map((r) => r.day)).toEqual([day(30)]);
  });
});

describe('the timers', () => {
  it('the sweep runs at start, and stops', async () => {
    const device = randomUUID();
    await sql`insert into usage_events (day, device, event, platform)
      values (current_date - 40, ${device}, 'active', 'web')`;
    const stop = startUsageSweep(sql);
    await expect.poll(async () => (await rows()).length).toBe(0);
    stop();
  });

  it('the stats report logs counts once a day, the usage only where it is taken', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      const stop = startStatsReport(sql, true);
      await expect.poll(() => info.mock.calls.length).toBe(1);
      stop();
      const [label, json] = info.mock.calls[0] as [string, string];
      expect(label).toBe('stats report:');
      const report = JSON.parse(json) as { funnel: { weeklyActive: number }; usage?: unknown[] };
      expect(typeof report.funnel.weeklyActive).toBe('number');
      expect(Array.isArray(report.usage)).toBe(true);

      info.mockClear();
      const off = startStatsReport(sql, false);
      await expect.poll(() => info.mock.calls.length).toBe(1);
      off();
      expect(JSON.parse(info.mock.calls[0]![1] as string)).not.toHaveProperty('usage');
    } finally {
      info.mockRestore();
    }
  });

  it('a failed report is logged as an error, not thrown', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const broken = { begin: () => {} } as unknown as typeof sql;
      const stop = startStatsReport(broken, false);
      await expect.poll(() => error.mock.calls.length).toBeGreaterThan(0);
      stop();
      expect(error.mock.calls[0]![0]).toBe('stats report failed');
    } finally {
      error.mockRestore();
    }
  });
});
