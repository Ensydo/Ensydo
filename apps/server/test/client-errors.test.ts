import { context, trace, TraceFlags } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { TracerProvider } from '@opentelemetry/sdk-trace';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { APP_ORIGIN, createApp } from '../src/app';
import { connect } from '../src/db';
import type { Telemetry } from '../src/telemetry';
import { testConfig } from './env';
import { Client } from './helpers';

const sql = connect(testConfig.databaseUrl);
afterAll(() => sql.end());

/** An instance that collects telemetry, off unless a user turns it on (as on app.ensydo.com). */
const telemetry = {
  config: {
    endpoints: {},
    headers: {},
    serviceName: 'ensydo',
    defaultOn: false,
  },
  middleware: (_c, next) => next(),
  identify: () => {},
  honourOptOut: () => {},
  wants: (user) => user.telemetry ?? false,
  forward: async () => 200,
  shutdown: async () => {},
} satisfies Telemetry;
const app = createApp({ config: testConfig, sql, telemetry });

const post = (body: unknown) =>
  app.request('http://app.test/api/client-errors', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: APP_ORIGIN },
    body: JSON.stringify(body),
  });
const report = (c: Client, errors: unknown[]) => c.json('/api/client-errors', 'POST', { errors });

/** A user who turned on Send diagnostics. */
async function diagnosing(name: string) {
  const c = new Client(app);
  await c.login(name);
  await c.json('/api/me/telemetry', 'PUT', { on: true });
  return c;
}

describe('client errors', () => {
  it('logs nothing from anyone who has not turned on Send diagnostics', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const boom = { at: 1, where: 'native start', message: 'Error: boom', native: true };
      // Without a login, and from an app (another origin).
      const res = await post({ errors: [boom] });
      expect(res.status).toBe(204);
      expect(res.headers.get('access-control-allow-origin')).toBe(APP_ORIGIN);
      // Signed in, with the default (off).
      const c = new Client(app);
      await c.login('client-errors-off');
      expect((await report(c, [boom])).status).toBe(204);
      // Turned on and off again.
      const d = await diagnosing('client-errors-on-off');
      await d.json('/api/me/telemetry', 'PUT', { on: false });
      expect((await report(d, [boom])).status).toBe(204);
      // On, but the server collects no telemetry.
      const none = new Client(createApp({ config: testConfig, sql }));
      await none.login('client-errors-none');
      await none.json('/api/me/telemetry', 'PUT', { on: true });
      expect((await report(none, [boom])).status).toBe(204);

      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });

  it('logs console warnings as warnings and errors as errors, redacted', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const c = await diagnosing('client-errors-on');
      const res = await report(c, [
        { at: 1, where: 'console.warn', level: 'warn', message: 'slow https://x.test/a?q=secret' },
        { at: 2, where: 'sync', level: 'error', message: 'no user someone@example.com' },
        { at: 3, where: 'native start', message: 'Error: boom', native: true },
      ]);
      expect(res.status).toBe(204);
      expect(warn).toHaveBeenCalledWith(
        'client warn:',
        expect.stringContaining('slow https://x.test/a"'),
      );
      expect(error).toHaveBeenCalledWith(
        'client error:',
        expect.stringContaining('no user <email>'),
      );
      // Clients from before `level` only reported errors, but these went out as warnings.
      expect(warn).toHaveBeenCalledWith(
        'client error:',
        expect.stringContaining('"where":"native start"'),
      );
      // Not tied to the user.
      const logged = JSON.stringify([...warn.mock.calls, ...error.mock.calls]);
      expect(logged).not.toMatch(/secret|someone@|"user"/);
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });

  it('rejects malformed reports', async () => {
    expect((await post({ errors: [{ message: 1 }] })).status).toBe(400);
    expect(
      (await post({ errors: Array(21).fill({ at: 1, where: 'x', message: 'y' }) })).status,
    ).toBe(400);
  });

  it("logs reports outside the request's trace, so they can't be joined to the account", async () => {
    // A client's fetch span (tagged with its user) sends a traceparent the server's request span
    // continues; the console lines go out as OTLP logs in whatever trace is active (telemetry.ts).
    trace.setGlobalTracerProvider(new TracerProvider());
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    const traceId = '0af7651916cd43dd8448eb211c80319c';
    const traced = createApp({
      config: testConfig,
      sql,
      telemetry: {
        ...telemetry,
        middleware: (_c, next) =>
          context.with(
            trace.setSpanContext(context.active(), {
              traceId,
              spanId: 'b7ad6b7169203331',
              traceFlags: TraceFlags.SAMPLED,
            }),
            next,
          ),
      },
    });
    const c = new Client(traced);
    await c.login('client-errors-traced');
    await c.json('/api/me/telemetry', 'PUT', { on: true });
    const seen: (string | undefined)[] = [];
    const inTrace = () => seen.push(trace.getSpanContext(context.active())?.traceId);
    const warn = vi.spyOn(console, 'warn').mockImplementation(inTrace);
    const error = vi.spyOn(console, 'error').mockImplementation(inTrace);
    try {
      const res = await c.json('/api/client-errors', 'POST', {
        errors: [
          { at: 1, where: 'x', message: 'boom', level: 'error' },
          { at: 2, where: 'x', message: 'hmm', level: 'warn' },
        ],
      });
      expect(res.status).toBe(204);
      expect(seen).toEqual([undefined, undefined]);
    } finally {
      warn.mockRestore();
      error.mockRestore();
      trace.disable();
      context.disable();
    }
  });
});

describe('problem reports (asked for, 8hkzzCvi)', () => {
  const postReports = (body: unknown, ip: string) =>
    app.request('http://app.test/api/problem-reports', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: APP_ORIGIN, 'x-forwarded-for': ip },
      body: JSON.stringify(body),
    });
  const one = {
    kind: 'crash list-view typeerror abc.js:12',
    source: 'crash',
    where: 'list-view',
    message: 'TypeError: x is undefined, see https://app.ensydo.com/l/AbCdEfGh?q=milk',
    stack: ['at f (https://app.ensydo.com/_app/abc.js:12:34)'],
    version: '1.2.3',
    platform: 'web',
    screen: '/l/:id',
    at: 1,
    uptime: 5,
  };

  it('logs a report without a session, whatever diagnostics say, redacted', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await postReports({ reports: [one] }, '10.9.0.1');
      expect(res.status).toBe(204);
      expect(res.headers.get('access-control-allow-origin')).toBe(APP_ORIGIN);
      const lines = warn.mock.calls.filter(([what]) => what === 'client report:');
      expect(lines).toHaveLength(1);
      const logged = JSON.parse(lines[0]![1] as string) as Record<string, unknown>;
      expect(logged).toMatchObject({ source: 'crash', where: 'list-view', screen: '/l/:id' });
      expect(JSON.stringify(logged)).not.toContain('AbCdEfGh');
      expect(JSON.stringify(logged)).not.toContain('milk');
      expect(logged).not.toHaveProperty('user');
      // Only what the person saw in "What's in it": no user agent either.
      expect(Object.keys(logged).sort()).toEqual(Object.keys(one).sort());
    } finally {
      warn.mockRestore();
    }
  });

  it('takes only its own fields, a known source, platform and screen shape', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const bad of [
        { ...one, title: 'Buy milk' },
        { ...one, source: 'other' },
        { ...one, where: 'Buy milk' },
        { ...one, screen: '/tag/Buy milk' },
        { ...one, platform: 'ios' },
        { ...one, kind: 'crash Buy Milk!' },
        { ...one, stack: 'at f' },
      ])
        expect((await postReports({ reports: [bad] }, '10.9.0.2')).status).toBe(400);
      expect((await postReports({ reports: [] }, '10.9.0.2')).status).toBe(400);
      expect((await postReports({ reports: Array(6).fill(one) }, '10.9.0.2')).status).toBe(400);
      expect(warn.mock.calls.filter(([what]) => what === 'client report:')).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });

  it('limits how often one address sends', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++)
        statuses.push((await postReports({ reports: [one] }, '10.9.0.3')).status);
      expect(statuses.slice(0, 10).every((s) => s === 204)).toBe(true);
      expect(statuses[10]).toBe(429);
    } finally {
      warn.mockRestore();
    }
  });
});
