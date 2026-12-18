/**
 * The clients' telemetry on its way to the collector (black box). The suite's server has no
 * collector (no OTEL_EXPORTER_OTLP_ENDPOINT), so a signed-in request gets as far as that: 404
 * `not_found`. What goes through to a collector is in the in-process tests (test/telemetry.test.ts, and
 * the Rust server's telemetry.rs).
 */
import { describe, expect, it } from 'vitest';
import { Client, loggedIn } from './client';

const OTLP = JSON.stringify({ resourceSpans: [] });

describe('telemetry forwarding without a collector', () => {
  it('needs a login', async () => {
    const res = await new Client().request('/api/telemetry/v1/traces', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: OTLP,
    });
    expect(res.status).toBe(401);
  });

  it('answers 404 not_found for the signals, and for any other name', async () => {
    const me = await loggedIn('telemetry');
    for (const signal of ['traces', 'metrics', 'logs', 'nope', '%FF']) {
      const res = await me.request(`/api/telemetry/v1/${signal}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: OTLP,
      });
      expect(res.status, signal).toBe(404);
      expect(await res.json(), signal).toEqual({ error: 'not_found' });
    }
  });

  it('refuses a body over 512 KB first', async () => {
    const me = await loggedIn('telemetry-large');
    const res = await me.request('/api/telemetry/v1/traces', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: ' '.repeat(512 * 1024 + 1),
    });
    expect(res.status).toBe(413);
  });
});
