import { ROOT_CONTEXT, SpanKind, trace, type Context } from '@opentelemetry/api';
import {
  InMemoryLogRecordExporter,
  LoggerProvider,
  SimpleLogRecordProcessor,
  type LogRecordProcessor,
  type ReadWriteLogRecord,
} from '@opentelemetry/sdk-logs';
import { MeterProvider, MetricReader } from '@opentelemetry/sdk-metrics';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
  type ReadableSpan,
  type Span,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { connect } from '../src/db';
import { ChangeFeed } from '../src/events';
import {
  describeTelemetry,
  FilteringLogProcessor,
  FilteringSpanProcessor,
  markOptedOut,
  observeSyncStreams,
  withoutOptedOut,
  type Signal,
  type Telemetry,
} from '../src/telemetry';
import { testConfig, TEST_DATA_KEY } from './env';
import { Client } from './helpers';

const sql = connect(testConfig.databaseUrl);
afterAll(() => sql.end());

/** Records what would go to the collector. */
function fakeTelemetry(defaultOn: boolean) {
  const sent: { signal: Signal; body: string; type: string }[] = [];
  const telemetry: Telemetry = {
    config: { endpoints: {}, headers: {}, serviceName: 'ensydo', defaultOn },
    middleware: (_c, next) => next(),
    identify: () => {},
    honourOptOut: () => {},
    wants: (user) => user.telemetry ?? defaultOn,
    forward: async (signal, body, type) => {
      sent.push({ signal, body, type });
      return 200;
    },
    shutdown: async () => {},
  };
  return { telemetry, sent };
}

const me = async (c: Client) =>
  ((await (await c.request('/api/me')).json()) as { telemetry: unknown }).telemetry;

const send = (
  c: Client,
  signal: string,
  type = 'application/json',
  body = '{"resourceSpans":[]}',
) =>
  c.request(`/api/telemetry/v1/${signal}`, {
    method: 'POST',
    headers: { 'content-type': type },
    body,
  });

const resource = (attributes: Record<string, string>) => ({
  resource: {
    attributes: Object.entries(attributes).map(([key, stringValue]) => ({
      key,
      value: { stringValue },
    })),
  },
  scopeSpans: [],
});

describe('telemetry', () => {
  it('is off without an OTLP endpoint', async () => {
    const c = new Client(createApp({ config: testConfig, sql }));
    await c.login('telemetry-none');
    expect(await me(c)).toEqual({ available: false, on: false });
    expect((await send(c, 'traces')).status).toBe(404);
  });

  it('forwards a user’s telemetry until they turn it off', async () => {
    const { telemetry, sent } = fakeTelemetry(true);
    const c = new Client(createApp({ config: testConfig, sql, telemetry }));
    await c.login('telemetry-on');
    expect(await me(c)).toEqual({ available: true, on: true });

    expect((await send(c, 'traces')).status).toBe(204);
    expect(sent).toEqual([
      { signal: 'traces', body: '{"resourceSpans":[]}', type: 'application/json' },
    ]);
    expect((await send(c, 'profiles')).status).toBe(404);
    expect((await send(c, 'logs')).status).toBe(404);
    expect((await send(c, 'traces', 'text/plain')).status).toBe(415);
    expect((await send(c, 'traces', 'application/x-protobuf')).status).toBe(415);

    expect((await c.json('/api/me/telemetry', 'PUT', { on: false })).status).toBe(204);
    expect(await me(c)).toEqual({ available: true, on: false });
    expect((await send(c, 'traces')).status).toBe(403);
    expect(sent).toHaveLength(1);
  });

  it('follows the instance default until the user chooses', async () => {
    const { telemetry } = fakeTelemetry(false);
    const c = new Client(createApp({ config: testConfig, sql, telemetry }));
    await c.login('telemetry-default-off');
    expect(await me(c)).toEqual({ available: true, on: false });
    expect((await send(c, 'traces')).status).toBe(403);
    await c.json('/api/me/telemetry', 'PUT', { on: true });
    expect((await send(c, 'traces')).status).toBe(204);
  });

  it('forwards only the web app’s own service, tagged with the user who sent it', async () => {
    const { telemetry, sent } = fakeTelemetry(true);
    const c = new Client(createApp({ config: testConfig, sql, telemetry }));
    await c.login('telemetry-service');
    const id = ((await (await c.request('/api/me')).json()) as { id: string }).id;
    const traces = (...resources: unknown[]) =>
      send(c, 'traces', undefined, JSON.stringify({ resourceSpans: resources }));

    const ok = resource({
      'service.name': 'ensydo-web',
      'service.version': '1.0.0',
      'service.namespace': 'other',
      'user.id': 'someone-else',
      'ensydo.platform': 'web',
    });
    expect((await traces(ok)).status).toBe(204);
    expect(JSON.parse(sent[0]!.body)).toEqual({
      resourceSpans: [
        resource({
          'service.name': 'ensydo-web',
          'service.version': '1.0.0',
          'ensydo.platform': 'web',
          'user.id': id,
        }),
      ],
    });

    for (const bad of [
      [resource({ 'service.name': 'ensydo' })],
      [ok, resource({ 'service.name': 'ensydo' })],
      [resource({ 'ensydo.platform': 'web' })],
      [{ scopeSpans: [] }],
    ])
      expect((await traces(...bad)).status).toBe(400);
    expect((await send(c, 'traces', undefined, '{"resourceLogs":[]}')).status).toBe(400);
    expect((await send(c, 'metrics', undefined, '{"resourceSpans":[]}')).status).toBe(400);
    expect((await send(c, 'traces', undefined, 'not json')).status).toBe(400);
    expect(sent).toHaveLength(1);
  });

  it('takes IDs out of the URLs and paths older clients send', async () => {
    const { telemetry, sent } = fakeTelemetry(true);
    const c = new Client(createApp({ config: testConfig, sql, telemetry }));
    await c.login('telemetry-paths');
    const list = '7194f51f-a83b-447d-83f7-7534d1b4a35b';
    const attr = (key: string, stringValue: string) => ({ key, value: { stringValue } });
    const body = (path: string, url: string) => ({
      resourceSpans: [
        {
          ...resource({ 'service.name': 'ensydo-web' }),
          scopeSpans: [
            {
              spans: [
                {
                  name: 'layout shift',
                  attributes: [attr('url.path', path), attr('ensydo.shift.target', 'div#task-row')],
                },
                { name: 'GET', attributes: [attr('url.full', url)] },
              ],
            },
          ],
        },
      ],
    });
    const traces = await send(
      c,
      'traces',
      undefined,
      JSON.stringify(
        body('/l/HS7FANsw/t/abcdefgh', `https://ensydo.test/api/spaces/${list}/members`),
      ),
    );
    expect(traces.status).toBe(204);
    const metrics = await send(
      c,
      'metrics',
      undefined,
      JSON.stringify({
        resourceMetrics: [
          {
            ...resource({ 'service.name': 'ensydo-web' }),
            scopeMetrics: [
              {
                metrics: [
                  {
                    name: 'web_vitals.lcp',
                    histogram: { dataPoints: [{ attributes: [attr('url.path', '/t/HS7FANsw')] }] },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    expect(metrics.status).toBe(204);
    const [spans, points] = sent.map((s) => JSON.parse(s.body) as unknown);
    expect(spans).toMatchObject({
      resourceSpans: [
        {
          scopeSpans: [
            {
              spans: [
                {
                  attributes: [
                    attr('url.path', '/l/:id/t/:id'),
                    attr('ensydo.shift.target', 'div#task-row'),
                  ],
                },
                { attributes: [attr('url.full', 'https://ensydo.test/api/spaces/:id/members')] },
              ],
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(points)).toContain('"/t/:id"');
    expect(sent.map((s) => s.body).join()).not.toMatch(/HS7FANsw|7194f51f/);
  });

  it('caps the bytes a user forwards per minute', async () => {
    const { telemetry, sent } = fakeTelemetry(true);
    const c = new Client(createApp({ config: testConfig, sql, telemetry }));
    await c.login('telemetry-bytes');
    const big = JSON.stringify({
      resourceSpans: [resource({ 'service.name': 'ensydo-web', pad: 'x'.repeat(400 * 1024) })],
    });
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await send(c, 'traces', undefined, big)).status);
    expect(statuses).toEqual([204, 204, 204, 204, 204, 429]);
    expect(sent).toHaveLength(5);
  });

  it('says in Retry-After when a refused client may send again (C1nOEEAz)', async () => {
    const { telemetry } = fakeTelemetry(true);
    const c = new Client(createApp({ config: testConfig, sql, telemetry }));
    await c.login('telemetry-retry-after');
    let res: Response | undefined;
    for (let i = 0; i < 61; i++) res = await send(c, 'traces');
    expect(res!.status).toBe(429);
    const seconds = Number(res!.headers.get('retry-after'));
    expect(seconds).toBeGreaterThanOrEqual(1);
    expect(seconds).toBeLessThanOrEqual(60);
  });

  it('logs development diagnostics only for users who want telemetry', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { telemetry } = fakeTelemetry(true);
    const report = (c: Client) =>
      c.json('/api/client-errors', 'POST', {
        errors: [{ at: 1, where: 'dev: x', level: 'info', message: 'Buy milk' }],
      });
    try {
      const anonymous = new Client(createApp({ config: testConfig, sql, telemetry }));
      expect((await report(anonymous)).status).toBe(204);
      expect(info).not.toHaveBeenCalled();

      const c = new Client(createApp({ config: testConfig, sql, telemetry }));
      await c.login('telemetry-dev');
      expect((await report(c)).status).toBe(204);
      expect(info).toHaveBeenCalledWith('client info:', expect.stringContaining('Buy milk'));

      info.mockClear();
      await c.json('/api/me/telemetry', 'PUT', { on: false });
      expect((await report(c)).status).toBe(204);
      expect(info).not.toHaveBeenCalled();

      const none = new Client(createApp({ config: testConfig, sql }));
      await none.login('telemetry-dev-none');
      expect((await report(none)).status).toBe(204);
      expect(info).not.toHaveBeenCalled();
    } finally {
      info.mockRestore();
    }
  });

  it('needs a login', async () => {
    const { telemetry } = fakeTelemetry(true);
    const c = new Client(createApp({ config: testConfig, sql, telemetry }));
    expect((await send(c, 'traces')).status).toBe(401);
  });
});

describe('opted-out requests', () => {
  /** The server's span and log processors, in front of exporters that keep what they get. */
  function pipeline() {
    const spans = new InMemorySpanExporter();
    const tracer = new TracerProvider({
      spanProcessors: [new FilteringSpanProcessor(new SimpleSpanProcessor({ exporter: spans }))],
    }).getTracer('test');
    const records = new InMemoryLogRecordExporter();
    const logger = new LoggerProvider({
      processors: [new FilteringLogProcessor(new SimpleLogRecordProcessor({ exporter: records }))],
    }).getLogger('test');
    return {
      sent: () => [
        ...spans.getFinishedSpans().map((s) => s.name),
        ...records.getFinishedLogRecords().map((r) => String(r.body)),
      ],
      request(name: string, parent: Context = ROOT_CONTEXT) {
        const span = tracer.startSpan(name, { kind: SpanKind.SERVER }, parent);
        return { span, ctx: trace.setSpan(parent, span) };
      },
      child: (name: string, ctx: Context) => tracer.startSpan(name, {}, ctx),
      log: (body: string, ctx: Context) => logger.emit({ body, context: ctx }),
    };
  }

  it('drop what ran before the request knew whose it was, and all it causes later', () => {
    const p = pipeline();
    const { span, ctx } = p.request('POST /api/sync/push');
    p.child('SELECT sessions', ctx).end();
    p.log('session found', ctx);
    markOptedOut(span);
    const notify = p.child('SELECT pg_notify', ctx);
    span.end();
    notify.end();
    // The trailing wake, 30 s later: the trace is forgotten by then, not its context.
    const wake = p.child('wake', ctx);
    p.log('wake failed (unifiedpush 507)', trace.setSpan(ctx, wake));
    wake.end();
    expect(p.sent()).toEqual([]);
  });

  it('of others go out once the request is over, without emails', () => {
    const p = pipeline();
    const { span, ctx } = p.request('GET /api/me');
    p.child('SELECT sessions', ctx).end();
    p.log('mail to bob@example.test failed', ctx);
    // Held: the request could still turn out to be an opted-out user's.
    expect(p.sent()).toEqual([]);
    span.end();
    expect(p.sent()).toEqual(['SELECT sessions', 'GET /api/me', 'mail to <email> failed']);
    p.child('wake', ctx).end();
    expect(p.sent()).toContain('wake');
  });

  it('stay dropped while any of them in a shared trace is running', () => {
    const p = pipeline();
    const client = trace.setSpanContext(ROOT_CONTEXT, {
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
      traceFlags: 1,
      isRemote: true,
    });
    const first = p.request('GET /first', client);
    const second = p.request('GET /second', client);
    markOptedOut(second.span);
    p.child('SELECT', first.ctx).end();
    first.span.end();
    second.span.end();
    expect(p.sent()).toEqual([]);
    // All of it is over: the trace is forgotten (the user turned diagnostics on since).
    p.request('GET /third', client).span.end();
    expect(p.sent()).toEqual(['GET /third']);
  });

  it('record no metrics', async () => {
    const p = pipeline();
    class Reader extends MetricReader {
      protected async onForceFlush() {}
      protected async onShutdown() {}
    }
    const reader = new Reader();
    const meters = withoutOptedOut(new MeterProvider({ readers: [reader] }));
    const durations = meters.getMeter('test').createHistogram('http.server.request.duration');
    const quiet = p.request('POST /api/sync/push');
    markOptedOut(quiet.span);
    durations.record(1, { route: '/api/sync/push' }, quiet.ctx);
    durations.record(2, { route: '/api/me' }, p.request('GET /api/me').ctx);
    const { resourceMetrics } = await reader.collect();
    const routes = resourceMetrics.scopeMetrics
      .flatMap((s) => s.metrics)
      .flatMap((m) => m.dataPoints.map((d) => d.attributes.route));
    expect(routes).toEqual(['/api/me']);
  });
});

describe('what goes to the collector', () => {
  const inner = () => {
    const out: unknown[] = [];
    return {
      out,
      onStart: () => {},
      onEnd: (x: unknown) => void out.push(x),
      onEmit: (x: unknown) => void out.push(x),
      forceFlush: async () => {},
      shutdown: async () => {},
    };
  };

  it('has URLs without their query, tag names or IDs, and exceptions redacted', () => {
    const to = inner();
    const processor = new FilteringSpanProcessor(to as unknown as SpanProcessor);
    const list = '7194f51f-a83b-447d-83f7-7534d1b4a35b';
    const attributes = {
      'url.full': 'https://ensydo.test/tag/secret-project?code=123',
      'http.route': '/api/spaces/:id/members',
      'url.path': `/api/spaces/${list}/members`,
      'http.target': '/l/HS7FANsw/t/abcdefgh?q=1',
      other: 1,
    };
    const events = [
      {
        attributes: {
          'exception.message': 'failed for ann@example.test',
          'exception.stacktrace': 'at https://ensydo.test/x?token=abc',
          'exception.type': 'Error',
        },
      },
      {},
    ];
    const span = {
      kind: SpanKind.SERVER,
      spanContext: () => ({ traceId: 'b'.repeat(32), spanId: '1' }),
      attributes,
      events,
    } as unknown as ReadableSpan;
    processor.onStart(span as unknown as Span, ROOT_CONTEXT);
    processor.onEnd(span);
    expect(to.out).toEqual([span]);
    expect(attributes).toEqual({
      'url.full': 'https://ensydo.test/tag/-',
      'http.route': '/api/spaces/:id/members',
      'url.path': '/api/spaces/:id/members',
      'http.target': '/l/:id/t/:id',
      other: 1,
    });
    expect(events[0]!.attributes).toEqual({
      'exception.message': 'failed for <email>',
      'exception.stacktrace': 'at https://ensydo.test/x',
      'exception.type': 'Error',
    });
  });

  it('takes emails and IDs out of logs', () => {
    const to = inner();
    const processor = new FilteringLogProcessor(to as unknown as LogRecordProcessor);
    const record = (body: unknown) => {
      const r = { body, setBody: (b: unknown) => (r.body = b) };
      return r as unknown as ReadWriteLogRecord & { body: unknown };
    };
    const plain = record('mail to bob@example.test failed');
    processor.onEmit(plain);
    expect(plain.body).toBe('mail to <email> failed');
    // An error's details, naming a list and a member: who is in which list.
    const detail = record(
      'Key (space_id, user_id)=(7194f51f-a83b-447d-83f7-7534d1b4a35b, 0a1b2c3d-4e5f-4061-8a7b-9c8d7e6f5a4b) already exists. at /l/HS7FANsw',
    );
    processor.onEmit(detail);
    expect(detail.body).toBe('Key (space_id, user_id)=(<id>, <id>) already exists. at /l/<id>');
    const structured = record({ n: 1 });
    processor.onEmit(structured);
    expect(to.out).toEqual([plain, detail, structured]);
  });
});

describe('telemetry config', () => {
  const base = {
    DATABASE_URL: 'postgres://x',
    ENSYDO_DATA_KEY: TEST_DATA_KEY,
    ENSYDO_APP_URL: 'https://ensydo.test',
  };

  it('is on with an endpoint, default off for users', () => {
    expect(loadConfig(base).telemetry).toBeUndefined();
    expect(
      loadConfig({
        ...base,
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel:4318/',
        OTEL_EXPORTER_OTLP_HEADERS: 'authorization=Bearer%20abc,x-team=1',
      }).telemetry,
    ).toEqual({
      endpoints: {
        traces: 'http://otel:4318/v1/traces',
        logs: 'http://otel:4318/v1/logs',
        metrics: 'http://otel:4318/v1/metrics',
      },
      headers: { authorization: 'Bearer abc', 'x-team': '1' },
      serviceName: 'ensydo',
      defaultOn: false,
    });
  });

  it('takes a full URL per signal, the base for the others (QGrWAibG)', () => {
    const traces = 'https://abc.traces.cockpit.nl-ams.scw.cloud/otlp/v1/traces';
    expect(
      loadConfig({
        ...base,
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel:4318',
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: traces,
        OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: ' ',
        OTEL_EXPORTER_OTLP_HEADERS: 'X-TOKEN=secret',
      }).telemetry,
    ).toMatchObject({
      endpoints: {
        traces,
        logs: 'http://otel:4318/v1/logs',
        metrics: 'http://otel:4318/v1/metrics',
      },
      headers: { 'X-TOKEN': 'secret' },
    });
    // Without a base, only the signals that have a URL go out.
    expect(
      loadConfig({ ...base, OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: traces }).telemetry?.endpoints,
    ).toEqual({ traces });
    expect(() => loadConfig({ ...base, OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'nope' })).toThrow(
      'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT is not a valid URL',
    );
    expect(
      loadConfig({ ...base, OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'nope', OTEL_SDK_DISABLED: 'true' })
        .telemetry,
    ).toBeUndefined();
  });

  it('takes TELEMETRY_DEFAULT and OTEL_SDK_DISABLED', () => {
    const env = { ...base, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel:4318' };
    expect(loadConfig({ ...env, ENSYDO_TELEMETRY_DEFAULT: 'on' }).telemetry?.defaultOn).toBe(true);
    expect(loadConfig({ ...env, OTEL_SDK_DISABLED: 'true' }).telemetry).toBeUndefined();
  });
});

describe('sync stream gauge', () => {
  class Reader extends MetricReader {
    protected async onForceFlush() {}
    protected async onShutdown() {}
  }
  const read = async (reader: Reader) => {
    const { resourceMetrics } = await reader.collect();
    const metric = resourceMetrics.scopeMetrics
      .flatMap((s) => s.metrics)
      .find((m) => m.descriptor.name === 'ensydo.sync.streams');
    return Object.fromEntries(
      (metric?.dataPoints ?? []).map((d) => [String(d.attributes.kind), d.value]),
    );
  };

  it('counts open streams by kind, and drops them when they close', async () => {
    const feed = new ChangeFeed();
    const reader = new Reader();
    observeSyncStreams(feed, new MeterProvider({ readers: [reader] }));
    expect(await read(reader)).toEqual({ app: 0, view: 0 });
    const close = feed.subscribe('u1', 's1', () => {});
    feed.subscribe('u1', 's2', () => {});
    const closeView = feed.subscribe('view:space', 'v', () => {});
    expect(await read(reader)).toEqual({ app: 2, view: 1 });
    close();
    closeView();
    expect(await read(reader)).toEqual({ app: 1, view: 0 });
  });
});

describe('describeTelemetry', () => {
  it('names the signals and their hosts, never a path or a token', () => {
    const line = describeTelemetry({
      endpoints: { metrics: 'https://push.example.com/otlp/v1/metrics?x=1' },
      headers: { 'x-token': 'secret' },
      serviceName: 'ensydo-prod',
      defaultOn: false,
    });
    expect(line).toBe('telemetry on (ensydo-prod): traces=off, logs=off, metrics=push.example.com');
  });
});
