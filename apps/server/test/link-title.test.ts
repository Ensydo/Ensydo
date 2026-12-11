import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decode, fetchLinkTitle, MAX_PAGE_BYTES } from '../src/link-title';
import { Client, setupApp } from './helpers';

const { app } = setupApp();

let server: Server;
let base: string;
const seen: Record<string, string | undefined>[] = [];

const page = (head: string) => `<!doctype html><html><head>${head}</head><body>hi</body></html>`;

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({
      path: req.url,
      auth: req.headers.authorization,
      lang: req.headers['accept-language'],
    });
    const html = (body: string | Buffer, type = 'text/html; charset=utf-8') =>
      res.writeHead(200, { 'content-type': type }).end(body);
    switch (req.url) {
      case '/page':
        return html(page('<title>  Hello &amp; welcome\n  </title>'));
      case '/og':
        return html(page('<meta property="og:title" content="Open &quot;Graph&quot;">'));
      case '/gzip':
        return res
          .writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' })
          .end(gzipSync(page('<title>Zipped</title>')));
      case '/latin1':
        return html(
          Buffer.from(page('<meta charset="iso-8859-1"><title>Café</title>'), 'latin1'),
          'text/html',
        );
      case '/pdf':
        return html('%PDF-1.4', 'application/pdf');
      case '/none':
        return html(page(''));
      case '/moved':
        return res.writeHead(301, { location: '/page' }).end();
      case '/loop':
        return res.writeHead(302, { location: '/loop' }).end();
      case '/to-private':
        return res.writeHead(302, { location: 'http://10.1.2.3/' }).end();
      case '/to-loopback':
        return res.writeHead(302, { location: 'http://127.0.0.1:1/' }).end();
      case '/to-file':
        return res.writeHead(302, { location: 'file:///etc/passwd' }).end();
      case '/huge': {
        // Never ends: the reader stops at its limit.
        res.writeHead(200, { 'content-type': 'text/html' });
        res.write('<html><head><title>Big</title>');
        const pad = Buffer.alloc(64 * 1024, ' ');
        const more = () => {
          while (!res.destroyed && res.write(pad));
          if (!res.destroyed) res.once('drain', more);
        };
        return more();
      }
      case '/slow':
        // Headers, then nothing.
        return res.writeHead(200, { 'content-type': 'text/html' }).write('<html>');
      default:
        return res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  return new Promise<void>((r) => server.close(() => r()));
});

const allow = { allowHosts: ['localhost'] };

describe('fetching link titles', () => {
  it('reads a page’s title, og:title, compressed pages and other charsets', async () => {
    expect(await fetchLinkTitle(`${base}/page`, allow)).toBe('Hello & welcome');
    expect(await fetchLinkTitle(`${base}/og`, allow)).toBe('Open "Graph"');
    expect(await fetchLinkTitle(`${base}/gzip`, allow)).toBe('Zipped');
    expect(await fetchLinkTitle(`${base}/latin1`, allow)).toBe('Café');
    expect(await fetchLinkTitle(`${base}/moved`, allow)).toBe('Hello & welcome');
    // No title, or not a web page: null.
    expect(await fetchLinkTitle(`${base}/none`, allow)).toBeNull();
    expect(await fetchLinkTitle(`${base}/pdf`, allow)).toBeNull();
  });

  it('sends the language but never credentials from the link', async () => {
    await fetchLinkTitle(base.replace('http://', 'http://ann:secret@') + '/page', {
      ...allow,
      language: 'de-DE,de',
    });
    expect(seen.at(-1)).toMatchObject({ path: '/page', auth: undefined, lang: 'de-DE,de' });
  });

  it('refuses private, loopback and link-local addresses, also after a redirect', async () => {
    // localhost resolves to loopback: refused without the test's allowance.
    await expect(fetchLinkTitle(`${base}/page`)).rejects.toMatchObject({ code: 'blocked' });
    for (const url of [
      'http://127.0.0.1:1/',
      'http://[::1]:1/',
      'http://10.0.0.1/',
      'http://192.168.7.25:8080/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[fe80::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://0.0.0.0/',
    ])
      await expect(fetchLinkTitle(url), url).rejects.toMatchObject({ code: 'blocked' });
    // The redirect target is checked again (an allowed host doesn't carry over).
    await expect(fetchLinkTitle(`${base}/to-private`, allow)).rejects.toMatchObject({
      code: 'blocked',
    });
    await expect(fetchLinkTitle(`${base}/to-loopback`, allow)).rejects.toMatchObject({
      code: 'blocked',
    });
    await expect(fetchLinkTitle(`${base}/to-file`, allow)).rejects.toMatchObject({
      code: 'upstream',
    });
  });

  it('takes http and https only, and limits redirects, size and time', async () => {
    for (const url of ['file:///etc/passwd', 'ftp://example.com/', 'javascript:alert(1)', 'nope'])
      await expect(fetchLinkTitle(url), url).rejects.toMatchObject({ code: 'invalid_url' });
    await expect(fetchLinkTitle(`${base}/loop`, allow)).rejects.toMatchObject({
      code: 'too_many_redirects',
    });
    await expect(fetchLinkTitle(`${base}/missing`, allow)).rejects.toMatchObject({
      code: 'upstream',
    });
    // An endless page is read up to the limit, and the title found in it.
    expect(await fetchLinkTitle(`${base}/huge`, allow)).toBe('Big');
    const started = Date.now();
    await expect(
      fetchLinkTitle(`${base}/slow`, { ...allow, timeoutMs: 300 }),
    ).rejects.toMatchObject({ code: 'timeout' });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(MAX_PAGE_BYTES).toBeLessThanOrEqual(1024 * 1024);
  });

  it('decodes in the page’s charset, else UTF-8', () => {
    expect(decode(Buffer.from('<title>ü</title>', 'latin1'), 'latin1')).toContain('ü');
    expect(decode(Buffer.from('<title>ü</title>', 'latin1'), 'no-such-charset')).toContain(
      '\ufffd',
    );
  });

  it('needs a login and answers with the title or an error code only', async () => {
    expect((await new Client(app).json('/api/link-title', 'POST', { url: base })).status).toBe(401);
    const c = new Client(app);
    await c.login(`user-${randomUUID()}`);
    // The route allows no private hosts at all, not even the calendar's.
    const local = await c.json('/api/link-title', 'POST', { url: `${base}/page` });
    expect(local.status).toBe(400);
    expect(await local.json()).toEqual({ error: 'blocked' });
    const meta = await c.json('/api/link-title', 'POST', {
      url: 'http://169.254.169.254/latest/meta-data/',
    });
    expect(meta.status).toBe(400);
    const bad = await c.json('/api/link-title', 'POST', { url: 'file:///etc/passwd' });
    expect(await bad.json()).toEqual({ error: 'invalid_url' });
    expect((await c.json('/api/link-title', 'POST', { url: 'x'.repeat(5000) })).status).toBe(400);
  });
});
