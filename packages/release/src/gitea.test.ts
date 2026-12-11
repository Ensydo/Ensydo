import { writeFileSync, mkdtempSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { backoff, Gitea, type Status } from './gitea.ts';

/** A stand-in for Gitea's API: answers by route, records each request. */
let server: Server;
let api: string;
let seen: { method: string; url: string; auth: string; body: string }[];
let statuses: Status[] | null;
const st = (context: string, status: string): Status => ({
  context,
  status,
  description: '',
  target_url: '',
});

const read = (req: IncomingMessage) =>
  new Promise<string>((res) => {
    let b = '';
    req.on('data', (d: Buffer) => (b += d.toString('latin1')));
    req.on('end', () => res(b));
  });

beforeAll(async () => {
  server = createServer((req, res) => {
    void read(req).then((body) => {
      seen.push({
        method: req.method!,
        url: req.url!,
        auth: req.headers.authorization ?? '',
        body,
      });
      const json = (code: number, data: unknown) =>
        res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(data));
      const path = req.url!.replace('/api/v1/repos/o/r', '');
      if (path.startsWith('/commits/')) return json(200, { statuses });
      if (path === '/releases/tags/v1.0.0')
        return json(200, { id: 3, tag_name: 'v1.0.0', assets: [] });
      if (path.startsWith('/releases/tags/')) return json(404, { message: 'not found' });
      if (path === '/releases?limit=50') return json(200, [{ id: 3, tag_name: 'v1.0.0' }]);
      if (path === '/broken') return json(500, { message: 'boom' });
      if (req.method === 'DELETE') return res.writeHead(204).end();
      return json(201, { id: 42 });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  api = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/repos/o/r/`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  seen = [];
  statuses = [];
});

describe('Gitea', () => {
  it('knows the web address and sends the token', async () => {
    const g = new Gitea(api, 'secret');
    expect(g.web).toBe(api.replace('/api/v1/repos', '').replace(/\/$/, ''));
    await g.releases();
    expect(seen[0]).toMatchObject({
      method: 'GET',
      url: '/api/v1/repos/o/r/releases?limit=50',
      auth: 'token secret',
    });
  });

  it('finds a release by tag, null when there is none', async () => {
    const g = new Gitea(api, 't');
    expect((await g.release('v1.0.0'))?.id).toBe(3);
    expect(await g.release('v9.9.9')).toBeNull();
  });

  it('throws on errors, with the answer (no time left to retry)', async () => {
    const g = new Gitea(api, 't', { retryFor: 0 });
    await expect(g.get('/broken')).rejects.toThrow(/GET \/broken: 500 .*boom/);
    await expect(g.find('/broken')).rejects.toThrow(/500/);
    await expect(g.write('POST', '/broken', {})).rejects.toThrow(/POST \/broken: 500/);
  });

  it('writes JSON, and an empty answer as {}', async () => {
    const g = new Gitea(api, 't');
    expect(await g.write('POST', '/tags', { tag_name: 'v1' })).toEqual({ id: 42 });
    expect(seen[0]!.body).toBe('{"tag_name":"v1"}');
    expect(await g.write('DELETE', '/releases/3')).toEqual({});
  });

  it('only logs writes when dry, without the long text', async () => {
    const logged: string[] = [];
    const g = new Gitea(api, 't', { dry: true, log: (l) => logged.push(l) });
    expect(await g.write('POST', '/releases', { tag_name: 'v1', body: 'long' })).toEqual({ id: 0 });
    await g.write('DELETE', '/releases/3');
    await g.upload(3, '/tmp/x.apk');
    expect(seen).toEqual([]);
    expect(logged).toEqual([
      'DRY: POST /releases {"tag_name":"v1"}',
      'DRY: DELETE /releases/3',
      'DRY: POST /releases/3/assets?name=x.apk (/tmp/x.apk)',
    ]);
  });

  it('uploads a file as the form field attachment, its name escaped', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'gitea-')), 'ensydo-1.0+1.apk');
    writeFileSync(file, 'APK');
    await new Gitea(api, 't').upload(3, file);
    expect(seen[0]!.url).toBe('/api/v1/repos/o/r/releases/3/assets?name=ensydo-1.0%2B1.apk');
    expect(seen[0]!.body).toMatch(/name="attachment"; filename="ensydo-1.0\+1.apk"[\s\S]*APK/);
  });

  it('reads gate statuses and the CI state', async () => {
    const g = new Gitea(api, 't');
    statuses = null;
    expect(await g.ci('abc')).toBe('missing');
    statuses = [
      st('e2e', 'success'),
      st('CI / check (push)', 'pending'),
      st('CI / image (push)', 'success'),
    ];
    expect(await g.status('abc', 'e2e')).toMatchObject({ status: 'success' });
    expect(await g.status('abc', 'visual')).toBeNull();
    expect(await g.ci('abc')).toBe('pending');
    statuses = [st('CI / check (push)', 'error'), st('CI / image (push)', 'success')];
    expect(await g.ci('abc')).toBe('failure');
    statuses = [st('CI / check (push)', 'success'), st('e2e', 'failure')];
    expect(await g.ci('abc')).toBe('success');
  });
});

/** A fake fetch answering from a script: a status (with a body) or a thrown network error. */
function scripted(...answers: (number | Error)[]) {
  const calls: string[] = [];
  const waits: number[] = [];
  const logged: string[] = [];
  const fake = ((url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url.replace('http://g/api/v1/repos/o/r', '')}`);
    const a = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (a instanceof Error) return Promise.reject(a);
    return Promise.resolve(
      a === 204
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify(a < 300 ? { id: 7 } : { message: `got ${a}` }), {
            status: a,
          }),
    );
  }) as typeof fetch;
  const g = (retryFor?: number) =>
    new Gitea('http://g/api/v1/repos/o/r', 't', {
      fetch: fake,
      sleep: (ms) => Promise.resolve(waits.push(ms)),
      log: (l) => logged.push(l),
      retryFor,
    });
  return { g, calls, waits, logged };
}

describe('Gitea retries', () => {
  it('backs off from 2 s, doubling, at most a minute', () => {
    expect([1, 2, 3, 4, 5, 6, 10].map(backoff)).toEqual([
      2000, 4000, 8000, 16000, 32000, 60000, 60000,
    ]);
  });

  it('reads again after a 401, a 500, a 429 and a network error', async () => {
    const f = scripted(401, 500, 429, new TypeError('fetch failed'), 200);
    expect(await f.g().get('/actions/runs/4011')).toEqual({ id: 7 });
    expect(f.calls).toHaveLength(5);
    expect(f.waits).toEqual([2000, 4000, 8000, 16000]);
    expect(f.logged[0]).toBe(
      'GET /actions/runs/4011: 401 {"message":"got 401"}; trying again in 2 s',
    );
    expect(f.logged[3]).toBe('GET /actions/runs/4011: fetch failed; trying again in 16 s');
  });

  it('gives up once the time is up, with the last answer', async () => {
    const f = scripted(500);
    await expect(f.g(0).get('/x')).rejects.toThrow('GET /x: 500 {"message":"got 500"}');
    expect(f.calls).toHaveLength(1);
    // Default: 30 min of tries.
    const d = scripted(new TypeError('fetch failed'));
    await expect(d.g().text('/x')).rejects.toThrow('GET /x: fetch failed');
    expect(d.waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(30 * 60_000);
    expect(d.waits.length).toBeGreaterThan(25);
  });

  it("doesn't retry other errors, and find still answers null on 404", async () => {
    const f = scripted(403);
    await expect(f.g().get('/x')).rejects.toThrow(/403/);
    expect(f.calls).toHaveLength(1);
    const n = scripted(502, 404);
    expect(await n.g().find('/releases/tags/v9')).toBeNull();
    expect(n.calls).toHaveLength(2);
  });

  it('sends a write again only when Gitea refused it (401/429)', async () => {
    const f = scripted(401, 429, 201);
    expect(await f.g().write('POST', '/tags', { tag_name: 'v1' })).toEqual({ id: 7 });
    expect(f.calls).toEqual(['POST /tags', 'POST /tags', 'POST /tags']);
    // A 500 or a dropped connection may have created it: not sent twice.
    for (const a of [500, new TypeError('fetch failed')]) {
      const once = scripted(a, 201);
      await expect(once.g().write('POST', '/releases', {})).rejects.toThrow(/POST \/releases/);
      expect(once.calls).toHaveLength(1);
    }
  });

  it('asks `happened` after a failed write: sends it again on no, stops on yes', async () => {
    const asked: number[] = [];
    const f = scripted(500, new TypeError('fetch failed'), 204);
    const happened = () => Promise.resolve(!!asked.push(f.waits.length) && false);
    expect(await f.g().write('POST', '/dispatches', { ref: 'main' }, happened)).toEqual({});
    expect(f.calls).toHaveLength(3);
    // Asked after each wait, not before.
    expect(asked).toEqual([1, 2]);

    const done = scripted(500);
    const r = await done.g().write('POST', '/dispatches', {}, () => Promise.resolve(true));
    expect(r).toEqual({});
    expect(done.calls).toHaveLength(1);
  });

  it('uploads again after a 401', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'gitea-')), 'a.apk');
    writeFileSync(file, 'APK');
    const f = scripted(401, 201);
    await f.g().upload(3, file);
    expect(f.calls).toEqual([
      'POST /releases/3/assets?name=a.apk',
      'POST /releases/3/assets?name=a.apk',
    ]);
  });
});
