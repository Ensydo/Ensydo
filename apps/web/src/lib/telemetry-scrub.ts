import type { Attributes, Context } from '@opentelemetry/api';
import type { ReadableSpan, Span, SpanProcessor } from '@opentelemetry/sdk-trace';
import { telemetryPath, telemetryUrl } from '@ensydo/kernel/redact';

/**
 * What a span may say about where it went, without what the user typed (
 * "Always exclude task details"): URLs the SDK's instrumentations and our own spans set, cut by
 * core's `telemetryUrl` (no queries, no tag names, no IDs: `/l/<code>` as `/l/:id`, so a span
 * doesn't say who opened which list (HS7FANsw); only the origin of other sites: calendar feeds,
 * images in descriptions). Kept apart from telemetry-otel.ts so it can be tested.
 */
const URL_KEYS = ['url.full', 'http.url'];
const PATH_KEYS = ['url.path', 'http.target'];

/**
 * Requests the fetch instrumentation leaves alone (no span, no traceparent): the SDK's own
 * exports, the long-lived change stream, and error reports, which go without the account
 * (docs/architecture/telemetry.md): a span tagged with the user would put them in a trace that
 * names it. And feedback, on any server: it lives in the database, never in telemetry (ouzTWmji).
 */
export const UNTRACED_URLS = [
  /\/api\/telemetry\//,
  /\/api\/sync\/events/,
  /\/api\/client-errors/,
  /\/api\/feedback(\/|$|\?)/,
  // Anonymous usage statistics: never in a trace that names the account (pYYOGHqD)
  /\/api\/usage$/,
];

/** Changes `attributes` in place; `own`: the app's and its server's origins. */
export function scrubAttributes(attributes: Attributes, own: readonly string[]) {
  for (const key of URL_KEYS) {
    const value = attributes[key];
    if (typeof value === 'string') attributes[key] = telemetryUrl(value, own);
  }
  for (const key of PATH_KEYS) {
    const value = attributes[key];
    if (typeof value === 'string') attributes[key] = telemetryPath(value);
  }
  if (typeof attributes['url.query'] === 'string') attributes['url.query'] = '';
}

/** Scrubs every span's attributes (`scrubAttributes`) before it's sent. */
export class ScrubbingSpanProcessor implements SpanProcessor {
  constructor(
    private inner: SpanProcessor,
    private own: readonly string[],
  ) {}
  onStart(span: Span, context: Context) {
    this.inner.onStart(span, context);
  }
  onEnd(span: ReadableSpan) {
    // All attributes are there by now; the object is the span's own, still writable here.
    scrubAttributes(span.attributes as Attributes, this.own);
    this.inner.onEnd(span);
  }
  forceFlush() {
    return this.inner.forceFlush();
  }
  shutdown() {
    return this.inner.shutdown();
  }
}
