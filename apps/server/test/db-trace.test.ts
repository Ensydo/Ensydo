import { randomUUID } from 'node:crypto';
import { context, trace, type Attributes } from '@opentelemetry/api';
import { httpInstrumentationMiddleware } from '@hono/otel';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { createApp } from '../src/app';
import { connect } from '../src/db';
import { shapeOf } from '../src/db-trace';
import type { Telemetry } from '../src/telemetry';
import { testConfig } from './env';
import { Client } from './helpers';

/**
 * Query spans (Aa9YsSkV): each query a request runs is a child of the request's span, with the
 * statement's shape, table, row count and pool wait, and none of its values.
 */

const exporter = new InMemorySpanExporter();
const provider = new TracerProvider({
  spanProcessors: [new SimpleSpanProcessor({ exporter })],
});
trace.setGlobalTracerProvider(provider);
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
const tracer = trace.getTracer('test');

const sql = connect(testConfig.databaseUrl);
afterAll(async () => {
  await sql.end();
  await provider.shutdown();
  trace.disable();
  context.disable();
});
beforeEach(() => exporter.reset());

const telemetry: Telemetry = {
  config: {
    endpoints: {},
    headers: {},
    serviceName: 'ensydo',
    defaultOn: true,
  },
  middleware: httpInstrumentationMiddleware({ serviceName: 'ensydo' }),
  identify: () => {},
  honourOptOut: () => {},
  wants: () => true,
  forward: async () => 200,
  shutdown: async () => {},
};

const dbSpans = () => exporter.getFinishedSpans().filter((s) => s.attributes['db.system.name']);
const values = (attributes: Attributes) => JSON.stringify(Object.values(attributes));

describe('query spans', () => {
  it('nest under the request and carry no values', async () => {
    const c = new Client(createApp({ config: testConfig, sql, telemetry }));
    const name = `dbtrace-${randomUUID()}`;
    await c.login(name);
    const space = randomUUID();
    const id = randomUUID();
    // A sealed record's bytes (version 3, data.test.ts).
    const secret = Buffer.from([3, ...Buffer.from('Zebracanary dentist')]).toString('base64');
    exporter.reset();
    const res = await c.json('/api/sync/push', 'POST', {
      records: [
        { space_id: space, id: space, key_id: `${space}:1`, base_seq: 0, ciphertext: secret },
        { space_id: space, id, key_id: `${space}:1`, base_seq: 0, ciphertext: secret },
      ],
    });
    expect(res.status).toBe(200);

    const spans = exporter.getFinishedSpans();
    const request = spans.find((s) => s.name === 'POST /api/sync/push')!;
    expect(request).toBeDefined();
    const queries = dbSpans();
    expect(queries.length).toBeGreaterThan(2);
    for (const q of queries) {
      expect(q.parentSpanContext?.spanId).toBe(request.spanContext().spanId);
      expect(q.spanContext().traceId).toBe(request.spanContext().traceId);
      expect(q.attributes['db.operation.name']).toMatch(/^[A-Z]+$/);
      const text = values(q.attributes);
      for (const value of [name, space, id, secret, 'Zebracanary'])
        expect(text).not.toContain(value);
    }
    const insert = queries.find(
      (q) => q.attributes['db.operation.name'] === 'INSERT' && q.attributes['db.collection.name'],
    )!;
    expect(insert).toBeDefined();
    expect(insert.name).toBe(`INSERT ${insert.attributes['db.collection.name']}`);
    expect(insert.attributes['db.query.text']).toMatch(/\$1/);
    expect(insert.attributes['db.pool.wait_ms']).toBeTypeOf('number');
    expect(queries.some((q) => (q.attributes['db.response.returned_rows'] as number) > 0)).toBe(
      true,
    );
  });

  it('make no spans outside a traced request', async () => {
    await sql`select 1`;
    expect(dbSpans()).toEqual([]);
  });

  it('show the wait for a pooled connection', async () => {
    // One query in flight per connection: postgres.js 4 pipelines the second one otherwise, and
    // only a query that finds every connection full waits in the pool.
    const one = postgres(testConfig.databaseUrl, { max: 1, max_pipeline: 1, onnotice: () => {} });
    try {
      await tracer.startActiveSpan('request', async (span) => {
        await Promise.all([one`select pg_sleep(0.2)`, one`select 1 as x`]);
        span.end();
      });
    } finally {
      await one.end();
    }
    const [first, second] = dbSpans().sort(
      (a, b) =>
        (a.attributes['db.pool.waiting'] as number) - (b.attributes['db.pool.waiting'] as number),
    );
    expect(first!.attributes['db.pool.waiting']).toBe(0);
    expect(second!.attributes['db.pool.waiting']).toBe(1);
    expect(second!.attributes['db.pool.wait_ms']).toBeGreaterThan(100);
  });

  it('record a failure by its code, not its message', async () => {
    await tracer.startActiveSpan('request', async (span) => {
      await expect(sql`select ${'Zebracanary'}::uuid`).rejects.toThrow(/Zebracanary/);
      span.end();
    });
    const [q] = dbSpans();
    expect(q!.attributes['error.type']).toBe('22P02');
    expect(q!.status.code).toBe(2);
    expect(values(q!.attributes) + JSON.stringify(q!.events)).not.toContain('Zebracanary');
  });
});

describe('statement shape', () => {
  const shape = (strings: TemplateStringsArray, ..._: unknown[]) => shapeOf(strings, true);
  it('names the operation and the table', () => {
    expect(shape`insert into records ${1} values (${2})`).toMatchObject({
      operation: 'INSERT',
      table: 'records',
      text: 'insert into records $1 values ($2)',
    });
    expect(shape`
      select a from Spaces s join members m on true where id = ${1}`).toMatchObject({
      operation: 'SELECT',
      table: 'spaces',
    });
    expect(shape`update users set x = ${1}`).toMatchObject({ operation: 'UPDATE', table: 'users' });
    expect(shape`delete from sessions where id = ${1}`).toMatchObject({ table: 'sessions' });
    expect(shape`with x as (select 1) select * from x`).toMatchObject({ operation: 'WITH' });
    expect(shape`begin`).toEqual({ operation: 'BEGIN', table: undefined, text: 'begin' });
  });
  it('keeps no text of unsafe statements', () => {
    expect(shapeOf([`insert into t values ('secret')`], false)).toEqual({ operation: 'INSERT' });
  });
});
