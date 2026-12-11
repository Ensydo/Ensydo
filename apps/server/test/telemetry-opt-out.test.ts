import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { connect } from '../src/db';
import { ChangeFeed } from '../src/events';
import { startTelemetry, type Telemetry } from '../src/telemetry';
import type { WakeSend } from '../src/wake';
import { testConfig } from './env';
import { Client, type TestApp } from './helpers';

/**
 * Users without diagnostics never send spans or data, period
 * (https://app.ensydo.com/t/lGVHyj6d). The real pipeline, sending to a collector in this test: an
 * opted-out user's requests, sent in a trace of their own, cause what could slip through: the
 * session lookup's query (it ends before the request knows whose it is), `pg_notify` to the other
 * processes, a wake that goes out after the request ended and fails with a log line, and the
 * request durations metric. None of it may arrive, while another user's request does.
 */

const sql = connect(testConfig.databaseUrl);
let collector: Server;
const received: string[] = [];
let telemetry: Telemetry;
let stopFeed: () => Promise<void>;
const feed = new ChangeFeed();
const wakes: string[] = [];
const wake: WakeSend = async (t) => {
  wakes.push(t.endpoint);
  throw Object.assign(new Error('no subscriber yet'), { statusCode: 507 });
};

beforeAll(async () => {
  collector = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      received.push(`${req.url} ${body}`);
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  });
  await new Promise<void>((resolve) => collector.listen(0, '127.0.0.1', resolve));
  const { port } = collector.address() as AddressInfo;
  telemetry = startTelemetry(
    {
      endpoints: Object.fromEntries(
        (['traces', 'logs', 'metrics'] as const).map((s) => [
          s,
          `http://127.0.0.1:${port}/v1/${s}`,
        ]),
      ),
      headers: {},
      serviceName: 'ensydo',
      defaultOn: true,
    },
    'test',
  );
  stopFeed = await feed.listen(sql);
});

afterAll(async () => {
  await stopFeed();
  await sql.end();
  await new Promise((resolve) => collector.close(resolve));
});

/** The app as a client sees it whose requests carry a trace's `traceparent` once it has one. */
const inTrace = (app: TestApp, trace: { id?: string }): TestApp =>
  ({
    request: (input: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (trace.id)
        headers.set('traceparent', `00-${trace.id}-${randomBytes(8).toString('hex')}-01`);
      return app.request(input, { ...init, headers });
    },
  }) as TestApp;

const sealed = (s: string) => Buffer.from([3, ...Buffer.from(s)]).toString('base64');

describe('a user without diagnostics', () => {
  it('leaves no span, log line or metric, not even of what their requests cause later', async () => {
    const app = createApp({
      config: testConfig,
      sql,
      telemetry,
      feed,
      wake,
      wakeDebounceMs: 300,
    });
    const quiet = randomBytes(16).toString('hex');
    const loud = randomBytes(16).toString('hex');

    // Their phone, subscribed to wakes, and the device they work on, which turns diagnostics off.
    const name = `telemetry-off-${randomUUID()}`;
    const phone = new Client(app);
    await phone.login(name);
    const endpoint = `https://ntfy.example.test/up${randomUUID()}`;
    await phone.json('/api/push/wake', 'PUT', {
      transport: 'unifiedpush',
      endpoint,
      keys: { p256dh: 'BPpublic', auth: 'secret' },
    });
    const trace: { id?: string } = {};
    const laptop = new Client(inTrace(app, trace));
    await laptop.login(name);
    expect((await laptop.json('/api/me/telemetry', 'PUT', { on: false })).status).toBe(204);
    const { id } = (await (await laptop.request('/api/me')).json()) as { id: string };

    // From now on in a trace of its own.
    trace.id = quiet;
    const push = () =>
      laptop.json('/api/sync/push', 'POST', {
        records: [
          {
            space_id: id,
            id: randomUUID(),
            key_id: 'master',
            ciphertext: sealed('x'),
            base_seq: 0,
          },
        ],
      });
    // The first change wakes the phone at once, the second one 300 ms later: after its request.
    expect((await push()).status).toBe(200);
    expect((await push()).status).toBe(200);
    await expect
      .poll(() => wakes.filter((e) => e === endpoint).length, { timeout: 10_000 })
      .toBe(2);

    // Someone who wants diagnostics, at the same time.
    const other = new Client(inTrace(app, { id: loud }));
    await other.login(`telemetry-on-${randomUUID()}`);
    expect((await other.request('/api/me')).status).toBe(200);
    console.warn('a line outside any request');

    await telemetry.shutdown();
    const sent = received.join('\n');
    // It did send: the other user's request, its query, logs and request durations.
    expect(sent).toContain(loud);
    expect(sent).toContain('select');
    expect(sent).toContain('a line outside any request');
    expect(sent).toContain('"/api/me"');
    // Nothing of the user without diagnostics.
    expect.soft(sent).not.toContain(quiet);
    expect.soft(sent).not.toContain('pg_notify');
    expect.soft(sent).not.toContain('"wake"');
    expect.soft(sent).not.toContain('wake failed');
    expect.soft(sent).not.toContain('/api/sync/push');
  });
});
