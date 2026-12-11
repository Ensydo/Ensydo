import { createRequire } from 'node:module';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { connect } from '../src/db';
import { SIGNALS, startTelemetry, type Telemetry } from '../src/telemetry';
import { testConfig } from './env';
import { Client } from './helpers';

/**
 * Nothing a user typed leaves through telemetry (task details are always excluded,
 * https://app.ensydo.com/t/5QemksMo). The real pipeline, sending to a collector in this test: a
 * canary typed into a task's title and a member's email goes everywhere the server can see it (a
 * query, client errors, a log line), and must not come out. (Only /api has spans: the web app's
 * pages, `/tag/<name>` among them, are served without.) Nor does a list's ID in a path, next to
 * the user's ID: who is in which list (HS7FANsw).
 */

const CANARY = 'Zebracanary';
const TITLE = `"${CANARY} call the dentist on Friday"`;
const EMAIL = `${CANARY.toLowerCase()}@example.com`;

const sql = connect(testConfig.databaseUrl);
let collector: Server;
const received: string[] = [];
/** Where each request went, with its token. */
const paths = new Set<string>();
let telemetry: Telemetry;
// The CommonJS module object that dependencies (systeminformation) call into.
const childProcess = createRequire(import.meta.url)('node:child_process') as Record<
  string,
  unknown
>;
const spawns = (
  ['exec', 'execSync', 'execFile', 'execFileSync', 'spawn', 'spawnSync'] as const
).map((name) => vi.spyOn(childProcess as never, name as never));

beforeAll(async () => {
  collector = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      received.push(`${req.url} ${body}`);
      paths.add(`${req.url} ${req.headers['x-token']}`);
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  });
  await new Promise<void>((resolve) => collector.listen(0, '127.0.0.1', resolve));
  const { port } = collector.address() as AddressInfo;
  telemetry = startTelemetry(
    {
      // One URL per signal, used as it is (as Scaleway Cockpit's, a host per signal: QGrWAibG).
      endpoints: Object.fromEntries(
        SIGNALS.map((s) => [s, `http://127.0.0.1:${port}/${s}-push/otlp/v1/${s}`]),
      ),
      headers: { 'x-token': 'push-token' },
      serviceName: 'ensydo',
      defaultOn: true,
    },
    'test',
  );
});

afterAll(async () => {
  await sql.end();
  await new Promise((resolve) => collector.close(resolve));
});

describe('telemetry canary', () => {
  it('sends no task details, only where and how long', async () => {
    const c = new Client(createApp({ config: testConfig, sql, telemetry }));
    await c.login('telemetry-canary');

    // A query (as the share target's).
    await c.request(`/api/me?title=${CANARY}#${CANARY}`);
    // An error on a device that names the task, and one with a member's email.
    await c.json('/api/client-errors', 'POST', {
      errors: [
        { at: 1, where: 'save', level: 'error', message: `bad title ${TITLE}` },
        { at: 2, where: 'share', level: 'warn', message: `no member ${EMAIL}` },
      ],
    });
    // An API key (2uQpvp2b): its auth, sealed master key and name, and the session it gives.
    const b64 = `${CANARY}${'A'.repeat(32)}=`;
    const keyId = '00000000-0000-4000-8000-00000000ca11';
    await c.json('/api/api-keys', 'POST', {
      id: keyId,
      auth: b64,
      sealed: { nonce: b64, ciphertext: b64 },
      name: { nonce: b64, ciphertext: b64 },
    });
    const login = await c.json('/api/auth/key', 'POST', { auth: b64 });
    const { token } = (await login.json()) as { token: string };
    expect(token).toBeTruthy();
    await c.request('/api/api-keys');
    await c.request(`/api/api-keys/${keyId}`, { method: 'DELETE' });
    // A list's members and attachments: its ID is in the path.
    const list = '00000000-0000-4000-8000-0000000115ca';
    await c.request(`/api/spaces/${list}/members`);
    await c.request(`/api/spaces/${list}/files/${keyId}`);
    // A mail error naming its recipient, as SMTP servers do.
    console.warn('invitation email failed:', `550 <${EMAIL}>: Recipient address rejected`);

    // A client's metrics, forwarded to the metrics URL.
    expect(await telemetry.forward('metrics', '{"resourceMetrics":[]}', 'application/json')).toBe(
      200,
    );

    await telemetry.shutdown();
    // Each signal went to its own URL, with the headers.
    expect([...paths].sort()).toEqual(
      SIGNALS.map((s) => `/${s}-push/otlp/v1/${s} push-token`).sort(),
    );
    const sent = received.join('\n');
    // It did send: the requests' spans and the logs.
    expect(sent).toContain('http://app.test/api/me"');
    expect(sent).toContain('http://app.test/api/spaces/:id/members"');
    expect(sent).toContain('http://app.test/api/spaces/:id/files/:id"');
    expect(sent).not.toContain(list);
    expect(sent).not.toContain(keyId);
    expect(sent).toContain('client error:');
    expect(sent).toContain('Recipient address rejected');
    expect(sent.toLowerCase()).not.toContain(CANARY.toLowerCase());
    expect(sent).not.toContain(token);
    // Collecting starts no process: a synchronous one blocks the event loop for as long as it
    // waits (`ip route` sat 14 s behind a Docker network being created on a CI runner, 8uyFfnWE).
    for (const spawn of spawns) expect(spawn).not.toHaveBeenCalled();
  });

  it('drops a client’s signal that has no endpoint, sends it nowhere else', async () => {
    const { port } = collector.address() as AddressInfo;
    const logsOnly = startTelemetry(
      {
        endpoints: { logs: `http://127.0.0.1:${port}/logs-only/v1/logs` },
        headers: {},
        serviceName: 'ensydo',
        defaultOn: true,
      },
      'test',
    );
    paths.clear();
    expect(await logsOnly.forward('traces', '{"resourceSpans":[]}', 'application/json')).toBe(204);
    await logsOnly.shutdown();
    expect([...paths].every((path) => path.startsWith('/logs-only/v1/logs '))).toBe(true);
  });
});
