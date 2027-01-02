import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Pulls } from './unanswered';

// A real server and a real fetch: when an answer counts as begun is theirs to say.
describe('Pulls', () => {
  const asked: { url: string; res: ServerResponse }[] = [];
  let arrived = () => {};
  const server = createServer((req, res) => {
    asked.push({ url: req.url!, res });
    arrived();
  });
  let base = '';
  const next = () => new Promise<void>((r) => (arrived = r));
  const pulls = (limit = 10_000) => new Pulls(fetch, limit);

  beforeEach(async () => {
    asked.length = 0;
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });

  it('a pull without an answer is given up, once, and fails like one that got no answer', async () => {
    const p = pulls();
    const came = next();
    const pull = p.fetch(`${base}/sync/pull`, { method: 'POST' });
    await came;
    const out = p.unanswered!;
    out.cut();
    out.cut();
    await expect(pull).rejects.toMatchObject({ name: 'AbortError' });
    expect(p.unanswered).toBeNull();
  });

  it('a pull whose answer began is read to its end', async () => {
    const p = pulls();
    const came = next();
    const pull = p.fetch(`${base}/sync/pull`, { method: 'POST' });
    await came;
    const out = p.unanswered!;
    asked[0]!.res.writeHead(200).write('first ');
    const res = await pull;
    expect(p.unanswered).toBeNull();
    out.cut();
    asked[0]!.res.end('second');
    expect(await res.text()).toBe('first second');
  });

  it('a cut just as the answer comes: the one or the other, never half of it', async () => {
    const p = pulls();
    const ends = { answered: 0, cut: 0 };
    for (let i = 0; i < 200; i++) {
      const came = next();
      const pull = p.fetch(`${base}/sync/pull`, { method: 'POST' }).then(
        (res) => res.text(),
        (err: Error) => err.name,
      );
      await came;
      const out = p.unanswered!;
      asked.at(-1)!.res.end('all of it');
      for (let turn = 0; turn < i % 8; turn++) await new Promise((r) => setImmediate(r));
      out.cut();
      const end = await pull;
      expect(['all of it', 'AbortError']).toContain(end);
      ends[end === 'AbortError' ? 'cut' : 'answered']++;
    }
    expect(ends.answered).toBeGreaterThan(0);
    expect(ends.cut).toBeGreaterThan(0);
  });

  it('pushes, files and the rest have nothing to give up', async () => {
    const p = pulls();
    for (const path of ['/sync/push', '/sync/forget', '/files/abc', '/auth/logout']) {
      const came = next();
      const request = p.fetch(base + path, { method: 'POST' });
      await came;
      expect(p.unanswered, path).toBeNull();
      asked.at(-1)!.res.end();
      await request;
    }
  });

  it('the time limit ends a pull still, its body included', async () => {
    const p = pulls(300);
    await expect(p.fetch(`${base}/sync/pull`, { method: 'POST' })).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    const came = next();
    const pull = p.fetch(`${base}/sync/pull`, { method: 'POST' });
    await came;
    asked.at(-1)!.res.writeHead(200).write('first ');
    await expect((await pull).text()).rejects.toMatchObject({ name: 'TimeoutError' });
  });
});
