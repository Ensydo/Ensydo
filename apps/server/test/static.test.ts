import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { describe, expect, it } from 'vitest';
import { precompress } from '../src/precompress';
import { AI_ORIGINS, modelSource, webBuild, withStatic } from '../src/static';

const dir = mkdtempSync(join(tmpdir(), 'ensydo-static-'));
writeFileSync(join(dir, 'index.html'), '<!doctype html><script>boot()</script>app');
mkdirSync(join(dir, '_app/immutable'), { recursive: true });
writeFileSync(join(dir, '_app/immutable/a.js'), 'export {}');
const api = new Hono().get('/api/health', (c) => c.json({ ok: true }));
const app = withStatic(api, dir);

describe('static files', () => {
  it('caches existing immutable files for good', async () => {
    const res = await app.request('/_app/immutable/a.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('immutable');
  });

  it("answers missing files with an uncached 404, not the app's HTML", async () => {
    const res = await app.request('/_app/immutable/old-version.js');
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await app.request('/favicon-old.png')).status).toBe(404);
  });

  it('serves the app for client-side routes, revalidated each time', async () => {
    for (const path of ['/', '/share']) {
      const res = await app.request(path);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('app');
      expect(res.headers.get('cache-control')).toBe('no-cache');
    }
    expect((await app.request('/api/nope')).status).toBe(404);
  });

  it("keeps a list's read-only link out of search engines, with a neutral preview", async () => {
    const vdir = mkdtempSync(join(tmpdir(), 'ensydo-static-v-'));
    writeFileSync(join(vdir, 'index.html'), '<html><head><title>Ensydo</title></head>app</html>');
    // /s/ links; /v/ links made earlier still get the same page (it sends them on).
    for (const prefix of ['/s/', '/v/']) {
      const res = await withStatic(api, vdir).request(
        `${prefix}abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG`,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      const html = await res.text();
      expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
      expect(html).toContain('<meta property="og:title" content="A list shared on Ensydo" />');
      expect(html).toContain('app');
    }
  });

  it('sends security headers, and a CSP that allows only our scripts with the page', async () => {
    const page = await app.request('/');
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    const csp = page.headers.get('content-security-policy')!;
    const hash = createHash('sha256').update('boot()').digest('base64');
    expect(csp).toContain(`script-src 'self' 'wasm-unsafe-eval' 'sha256-${hash}'`);
    expect(csp).toContain("frame-ancestors 'none'");
    // No form sends anywhere else.
    expect(csp).toContain("form-action 'self'");
    // Fetches go to this origin, to Todoist's API for Settings › Import only, and to the models
    // Ask may use (cNWkU9Bm): the named clouds and Ollama / LM Studio on this computer.
    const ai = AI_ORIGINS.join(' ');
    expect(csp).toContain(
      `connect-src 'self' https://api.todoist.com https://app.ensydo.com ${ai};`,
    );
    expect(
      AI_ORIGINS.every((o) => /^(https:\/\/api\.|http:\/\/(localhost|127\.0\.0\.1):)/.test(o)),
    ).toBe(true);
    const api = await app.request('/api/health');
    expect(api.headers.get('x-content-type-options')).toBe('nosniff');
    expect(api.headers.get('content-security-policy')).toBeNull();
  });

  it('tells browsers to keep to https (HSTS) when the app is served over https only', async () => {
    const secure = withStatic(api, dir, { https: true });
    for (const path of ['/', '/api/health', '/_app/immutable/a.js'])
      expect((await secure.request(path)).headers.get('strict-transport-security')).toBe(
        'max-age=31536000',
      );
    // Plain http (development, a LAN install): a browser ignores it there, and nothing is sent.
    expect((await app.request('/')).headers.get('strict-transport-security')).toBeNull();
  });

  it('lets only this origin frame the motion lab stage, and nothing else', async () => {
    const stage = await app.request('/?motion-stage');
    expect(stage.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
    expect(stage.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    for (const path of ['/', '/l/abc?motion-stage', '/?other']) {
      const res = await app.request(path);
      expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      expect(res.headers.get('x-frame-options')).toBe('DENY');
    }
  });
});

describe('search by meaning’s model files (n232y15P)', () => {
  const models = mkdtempSync(join(tmpdir(), 'ensydo-models-'));
  const name = `${'a'.repeat(64)}.gz`;
  writeFileSync(join(models, name), 'model bytes');
  writeFileSync(join(models, 'notes.txt'), 'not a model file');

  it('serves MODEL_DIR’s hash-named files to any origin, cached for good', async () => {
    const served = withStatic(api, dir, { models: { dir: models } });
    const res = await served.request(`/models/${name}`, {
      headers: { Origin: 'https://localhost' },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('model bytes');
    // The Android and desktop apps load it from their own origin.
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    // Only model files: nothing else in the directory, and no app page for a missing one.
    for (const path of ['/models/notes.txt', `/models/${'b'.repeat(64)}.gz`]) {
      const miss = await served.request(path);
      expect(miss.status).toBe(404);
      expect(miss.headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('serves none without MODEL_DIR, or when MODEL_URL names another place', async () => {
    expect((await app.request(`/models/${name}`)).status).toBe(404);
    const elsewhere = withStatic(api, dir, {
      models: { dir: models, url: 'https://models.example/ensydo' },
    });
    expect((await elsewhere.request(`/models/${name}`)).status).toBe(404);
  });

  it('lets the app fetch from the downloads bucket (not the whole endpoint), and serves no MODEL_DIR then', async () => {
    const s3 = {
      endpoint: new URL('https://s3.storage.example'),
      bucket: 'downloads-test',
      region: 'eu-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
    };
    const bucket = withStatic(api, dir, { models: { dir: models }, downloads: s3 });
    const csp = (await bucket.request('/')).headers.get('content-security-policy')!;
    expect(csp).toContain(
      `connect-src 'self' https://api.todoist.com https://app.ensydo.com ${AI_ORIGINS.join(' ')} https://s3.storage.example/downloads-test/;`,
    );
    expect((await bucket.request(`/models/${name}`)).status).toBe(404);
    // An endpoint with a path of its own (a proxy in front of the store): the bucket under it.
    expect(modelSource({}, { ...s3, endpoint: new URL('https://store.example/s3/') })).toBe(
      'https://store.example/s3/downloads-test/',
    );
  });

  it('lets the app fetch from MODEL_URL’s origin, and from nowhere else new', async () => {
    const elsewhere = withStatic(api, dir, { models: { url: 'https://models.example/ensydo/' } });
    const csp = (await elsewhere.request('/')).headers.get('content-security-policy')!;
    expect(csp).toContain(
      `connect-src 'self' https://api.todoist.com https://app.ensydo.com ${AI_ORIGINS.join(' ')} https://models.example;`,
    );
  });
});

describe('compressed responses (VYz4NEkk)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ensydo-static-br-'));
  // A chunk like the build's: hashed name, a few hundred KB of repetitive code.
  const chunk = Array.from(
    { length: 4000 },
    (_, i) => `export const f${i} = (a) => a + ${i};`,
  ).join('\n');
  const html = `<!doctype html><script>boot()</script>${'<link rel="modulepreload" href="/_app/immutable/chunks/x.js">'.repeat(200)}`;
  writeFileSync(join(dir, 'index.html'), html);
  mkdirSync(join(dir, '_app/immutable/chunks'), { recursive: true });
  writeFileSync(join(dir, '_app/immutable/chunks/DjaA4au9.js'), chunk);
  writeFileSync(join(dir, '_app/immutable/chunks/tiny.js'), 'x');
  writeFileSync(join(dir, 'icon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  expect(await precompress(dir)).toBe(2);
  const sync = JSON.stringify({
    records: Array.from({ length: 300 }, (_, i) => ({ id: i, seq: i })),
  });
  const api = new Hono()
    .get('/api/sync/pull', (c) => c.json(JSON.parse(sync)))
    .get('/api/events', (c) => streamSSE(c, (s) => s.writeSSE({ data: 'x'.repeat(5000) })));
  const app = withStatic(api, dir);
  const get = (path: string, encoding?: string) =>
    app.request(path, { headers: encoding === undefined ? {} : { 'accept-encoding': encoding } });

  it('writes brotli and gzip copies next to text files, not next to images or files that grow', () => {
    const file = join(dir, '_app/immutable/chunks/DjaA4au9.js');
    expect(brotliDecompressSync(readFileSync(`${file}.br`)).toString()).toBe(chunk);
    expect(gunzipSync(readFileSync(`${file}.gz`)).toString()).toBe(chunk);
    expect(readFileSync(`${file}.br`).length).toBeLessThan(chunk.length / 5);
    expect(existsSync(join(dir, 'icon.png.br'))).toBe(false);
    expect(existsSync(join(dir, '_app/immutable/chunks/tiny.js.br'))).toBe(false);
  });

  it('sends a hashed chunk brotli’d, gzipped or raw by Accept-Encoding, same bytes, cached for good', async () => {
    const path = '/_app/immutable/chunks/DjaA4au9.js';
    const brotli = await get(path, 'gzip, deflate, br, zstd');
    expect(brotli.headers.get('content-encoding')).toBe('br');
    expect(brotliDecompressSync(Buffer.from(await brotli.arrayBuffer())).toString()).toBe(chunk);
    const gzipped = await get(path, 'gzip, deflate');
    expect(gzipped.headers.get('content-encoding')).toBe('gzip');
    expect(gunzipSync(Buffer.from(await gzipped.arrayBuffer())).toString()).toBe(chunk);
    const raw = await get(path);
    expect(raw.headers.get('content-encoding')).toBeNull();
    expect(await raw.text()).toBe(chunk);
    for (const res of [brotli, gzipped, raw]) {
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toMatch(/javascript/);
      expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect(res.headers.get('vary')).toMatch(/accept-encoding/i);
    }
    expect(Number(brotli.headers.get('content-length'))).toBeLessThan(chunk.length / 5);
  });

  it('sends the app page compressed too, with its CSP, on every client-side route', async () => {
    for (const path of ['/', '/l/abc']) {
      const res = await get(path, 'br');
      expect(res.headers.get('content-encoding')).toBe('br');
      expect(brotliDecompressSync(Buffer.from(await res.arrayBuffer())).toString()).toBe(html);
      expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      expect(res.headers.get('cache-control')).toBe('no-cache');
    }
  });

  it('answers a conditional request with an empty 304 while the file is unchanged (D0PbnR9j)', async () => {
    for (const path of ['/', '/l/abc', '/_app/immutable/chunks/DjaA4au9.js']) {
      const first = await get(path, 'br');
      const lastModified = first.headers.get('last-modified')!;
      expect(lastModified).toBeTruthy();
      const again = await app.request(path, {
        headers: { 'accept-encoding': 'br', 'if-modified-since': lastModified },
      });
      expect(again.status).toBe(304);
      expect(await again.text()).toBe('');
      expect(again.headers.get('last-modified')).toBe(lastModified);
      expect(again.headers.get('cache-control')).toBe(first.headers.get('cache-control'));
      expect(again.headers.get('vary')).toMatch(/accept-encoding/i);
      // A copy from another time (an older build, or a rollback's newer one): the file again.
      for (const since of [
        new Date(Date.parse(lastModified) - 60_000).toUTCString(),
        new Date(Date.parse(lastModified) + 60_000).toUTCString(),
        'not a date',
      ]) {
        const stale = await app.request(path, {
          headers: { 'accept-encoding': 'br', 'if-modified-since': since },
        });
        expect(stale.status).toBe(200);
        expect(brotliDecompressSync(Buffer.from(await stale.arrayBuffer())).length).toBeGreaterThan(
          0,
        );
      }
    }
    const head = await app.request('/', {
      method: 'HEAD',
      headers: { 'if-modified-since': (await get('/')).headers.get('last-modified')! },
    });
    expect(head.status).toBe(304);
    // Asked by ETag, which these files don't have: the file, not a 304 for a date it didn't ask by.
    const first = await get('/');
    const byTag = await app.request('/', {
      headers: { 'if-modified-since': first.headers.get('last-modified')!, 'if-none-match': '"x"' },
    });
    expect(byTag.status).toBe(200);
  });

  it('marks an unknown API path no-store, as the API marks its answers (data.test.ts)', async () => {
    expect((await get('/api/nope')).headers.get('cache-control')).toBe('no-store');
  });

  it('gzips API answers once, and leaves event streams alone', async () => {
    const pull = await get('/api/sync/pull', 'gzip, br');
    expect(pull.headers.get('content-encoding')).toBe('gzip');
    expect(pull.headers.get('vary')).toMatch(/accept-encoding/i);
    // Decoded once it's the JSON: not compressed twice.
    expect(gunzipSync(Buffer.from(await pull.arrayBuffer())).toString()).toBe(sync);
    expect((await get('/api/sync/pull')).headers.get('content-encoding')).toBeNull();
    const events = await get('/api/events', 'gzip, br');
    expect(events.headers.get('content-encoding')).toBeNull();
    expect(await events.text()).toContain('x'.repeat(5000));
  });
});

describe('webBuild', () => {
  it("reads the build's SvelteKit version, and is undefined without one", () => {
    const build = mkdtempSync(join(tmpdir(), 'ensydo-web-build-'));
    expect(webBuild(build)).toBeUndefined();
    expect(webBuild(undefined)).toBeUndefined();
    mkdirSync(join(build, '_app'));
    writeFileSync(join(build, '_app/version.json'), '{"version":"1764500000000"}');
    expect(webBuild(build)).toBe('1764500000000');
    rmSync(build, { recursive: true, force: true });
  });
});
