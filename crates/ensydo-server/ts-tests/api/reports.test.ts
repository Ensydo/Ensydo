/**
 * What the clients report (black box): anonymous usage statistics (the server in the stack takes
 * them, ENSYDO_USAGE_STATS=on), client errors and problem reports. None of them answers with what
 * it stored; what was stored or logged stays in the in-process tests.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Client, loggedIn } from './client';

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

describe('usage statistics', () => {
  const report = (days: unknown, extra: object = {}) => ({
    device: randomUUID(),
    platform: 'web',
    days,
    ...extra,
  });

  it('takes a device’s recent days, as often as it sends them', async () => {
    const c = new Client();
    const body = report([
      { day: today(), events: ['active', 'calendar', 'active'] },
      { day: daysAgo(3), events: [] },
    ]);
    expect((await c.json('/api/usage', 'POST', body)).status).toBe(204);
    expect((await c.json('/api/usage', 'POST', body)).status).toBe(204);
  });

  it('takes nothing beyond its schema', async () => {
    const c = new Client();
    for (const bad of [
      report([{ day: today(), events: ['active'] }], { user: 'someone' }),
      report([{ day: today(), events: ['other'] }]),
      report([{ day: daysAgo(10), events: ['active'] }]),
      report([{ day: '2026-02-31', events: ['active'] }]),
      report([]),
      { ...report([{ day: today(), events: [] }]), platform: 'watch' },
      { ...report([{ day: today(), events: [] }]), device: 'mine' },
    ]) {
      const res = await c.json('/api/usage', 'POST', bad);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'bad_request' });
    }
    const text = await c.request('/api/usage', {
      method: 'POST',
      body: JSON.stringify(report([{ day: today(), events: [] }])),
      headers: { 'content-type': 'text/plain' },
    });
    expect(text.status).toBe(415);
  });
});

describe('client errors and problem reports', () => {
  // The body as the core builds it (crates/ensydo-core/tests/feedback.rs).
  it('takes the Android app’s report of a move that failed', async () => {
    const moved = {
      kind: 'move failed read-quotaexceedederror',
      source: 'crash',
      where: 'move',
      message:
        'move failed read-quotaexceedederror, step written, failed tries 2, entries 1204, not moved 3, from 2026.12.1, android 14',
      stack: [],
      version: '2026.12.3',
      platform: 'android',
      screen: '/move',
      at: 5,
      uptime: 0,
    };
    const res = await new Client().json('/api/problem-reports', 'POST', { reports: [moved] });
    expect(res.status).toBe(204);
  });

  const error = { at: Date.now(), where: 'sync', message: 'failed for a@b.example' };
  const problem = {
    kind: 'sync failed',
    source: 'banner',
    where: 'sync',
    message: 'It failed',
    stack: ['at x (app.js:1:2)'],
    version: '1.0.0',
    platform: 'web',
    screen: '/today',
    at: Date.now(),
    uptime: 12,
  };

  it('takes errors from anyone, signed in or not, and forgets the unwanted ones', async () => {
    expect(
      (await new Client().json('/api/client-errors', 'POST', { errors: [error] })).status,
    ).toBe(204);
    const person = await loggedIn('client-errors');
    const res = await person.json('/api/client-errors', 'POST', {
      errors: [{ ...error, level: 'warn', stack: 'Error: x' }],
    });
    expect(res.status).toBe(204);
    // A message cut by UTF-16 units (the app's 2000), half an emoji at its end.
    const cut = { ...error, message: `x ${'😀'.slice(0, 1)}` };
    expect((await person.json('/api/client-errors', 'POST', { errors: [cut] })).status).toBe(204);
    for (const bad of [
      { errors: [{ ...error, level: 'fatal' }] },
      { errors: Array.from({ length: 21 }, () => error) },
      { errors: [{ ...error, where: 'x'.repeat(101) }] },
      {},
      // Arrays where objects go (a struct reads from one, field by field, if not refused).
      [[error]],
      { errors: [Object.values(error)] },
    ])
      expect((await new Client().json('/api/client-errors', 'POST', bad)).status).toBe(400);
    const form = await new Client().request('/api/client-errors', {
      method: 'POST',
      body: JSON.stringify({ errors: [error] }),
      headers: { 'content-type': 'text/plain' },
    });
    expect(form.status).toBe(415);
  });

  it('takes a report a person said yes to, and only its fields', async () => {
    const c = new Client();
    expect((await c.json('/api/problem-reports', 'POST', { reports: [problem] })).status).toBe(204);
    for (const bad of [
      { reports: [] },
      { reports: [{ ...problem, user: 'someone' }] },
      { reports: [{ ...problem, kind: 'Has Capitals' }] },
      { reports: [{ ...problem, screen: '/l/AbCdEfGh' }] },
      { reports: Array.from({ length: 6 }, () => problem) },
      { reports: [Object.values(problem)] },
    ]) {
      const res = await c.json('/api/problem-reports', 'POST', bad);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'bad_request' });
    }
  });
});
