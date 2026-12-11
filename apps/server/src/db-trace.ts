import dc from 'node:diagnostics_channel';
import { context, SpanKind, SpanStatusCode, trace, type Span } from '@opentelemetry/api';
import type postgres from 'postgres';

/**
 * A span per postgres.js query run inside a traced request, so a slow request shows which queries
 * it ran and how long each took (Aa9YsSkV: requests took 5–80 s and their spans had
 * no children to tell a lock from a stuck pooled connection).
 *
 * Attributes are the statement's shape only, never its parameters: the template's static strings
 * (our code) with `$n` where values go, the operation, the table, the row count, how long the
 * query waited in the pool for a connection and how many queries were waiting with it (postgres.js
 * 4 pipelines up to `max_pipeline` queries on a busy connection, so it waits there only when every
 * connection is full). A failure
 * records the SQLSTATE code, not the message (Postgres puts values in some messages).
 *
 * postgres.js publishes each query on the `postgres:query` diagnostics channel, with when it was
 * queued and when it went out on a connection; `start` runs in the caller's async context, so the
 * span nests under the request's. The channel doesn't say whether the text came from a template
 * or from `sql.unsafe`, so the Query's `run()` is wrapped to tell which query `start` is for.
 * Queries outside a traced request (timers, the change feed) get no span: they'd be thousands of
 * root spans a day.
 */

const tracer = trace.getTracer('ensydo-db');

interface Query {
  tagged: boolean;
  strings: readonly string[];
  run(): void;
}

/** The `postgres:query` channel's context (the fields used here). */
interface Traced {
  queued: number;
  sent: number | null;
  count: number | null;
  error?: unknown;
}

interface Shape {
  operation: string;
  table?: string;
  text?: string;
}

const TEXT_MAX = 2000;
const shapes = new WeakMap<readonly string[], Shape>();

/** The statement's operation, table and text from its static strings (cached per call site). */
export function shapeOf(strings: readonly string[], tagged: boolean): Shape {
  let shape = shapes.get(strings);
  if (shape) return shape;
  const text = strings
    .map((s, i) => (i ? `$${i}${s}` : s))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  const operation = (/^\(?\s*(\w+)/.exec(text)?.[1] ?? 'query').toUpperCase();
  const table =
    /^(?:insert\s+into|update|delete\s+from)\s+(\w+)/i.exec(text)?.[1] ??
    (operation === 'SELECT' || operation === 'WITH'
      ? /\bfrom\s+(\w+)/i.exec(text)?.[1]
      : undefined);
  // `sql.unsafe` strings are built at runtime and could hold values: only their operation.
  shape = tagged
    ? { operation, table: table?.toLowerCase(), text: text.slice(0, TEXT_MAX) }
    : { operation };
  shapes.set(strings, shape);
  return shape;
}

let installed = false;
/** The query whose `run()` is publishing `start` right now. */
let running: Query | undefined;
const open = new Map<Traced, Span>();

/** Traces the queries of `sql` (all instances share the Query class). Safe to call more than once. */
export function traceQueries(sql: postgres.Sql) {
  if (installed) return;
  installed = true;
  const probe = sql`select 1` as unknown as Query;
  const proto = Object.getPrototypeOf(probe) as Query;
  const run = proto.run;
  proto.run = function (this: Query) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the query `start` is published for
    running = this;
    try {
      run.call(this);
    } finally {
      running = undefined;
    }
  };
  dc.tracingChannel<Traced, Traced>('postgres:query').subscribe({
    start(x) {
      const query = running;
      if (query && trace.getSpan(context.active())?.isRecording()) open.set(x, start(query));
    },
    end() {},
    asyncStart() {},
    asyncEnd(x) {
      const span = open.get(x);
      if (!span) return;
      open.delete(x);
      if (x.sent !== null)
        span.setAttribute('db.pool.wait_ms', Math.round((x.sent - x.queued) * 10) / 10);
      end(span, x.count, x.error);
    },
    error() {},
  });
}

function start(query: Query) {
  const shape = shapeOf(query.strings, query.tagged);
  let waiting = 0;
  for (const x of open.keys()) if (x.sent === null) waiting++;
  return tracer.startSpan(shape.table ? `${shape.operation} ${shape.table}` : shape.operation, {
    kind: SpanKind.CLIENT,
    attributes: {
      'db.system.name': 'postgresql',
      'db.operation.name': shape.operation,
      ...(shape.table && { 'db.collection.name': shape.table }),
      ...(shape.text && { 'db.query.text': shape.text }),
      'db.pool.waiting': waiting,
    },
  });
}

function end(span: Span, count: number | null, error?: unknown) {
  if (typeof count === 'number') span.setAttribute('db.response.returned_rows', count);
  if (error) {
    const code = (error as { code?: unknown }).code;
    span.setAttribute('error.type', typeof code === 'string' ? code : 'error');
    span.setStatus({ code: SpanStatusCode.ERROR });
  }
  span.end();
}
