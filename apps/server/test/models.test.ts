import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config';
import { clientIp, MemoryCounter, parseNetworks } from '../src/limits';
import {
  MODEL_LINK_SECONDS,
  MODEL_LINKS_PER_DAY,
  MODEL_STREAMS_PER_DAY,
  modelRoutes,
  type ModelBucket,
} from '../src/routes/models';
import { S3Store } from '../src/storage';
import { testConfig, TEST_DATA_KEY } from './env';

const FILE = `${'a'.repeat(64)}.gz`;

/** A bucket that holds FILE ('gz bytes'); its links name the key and the seconds */
function fakeBucket() {
  const bucket = {
    presign: vi.fn(
      async (key: string, seconds: number) => `https://s3.example/m/${key}?sig=${seconds}`,
    ),
    get: vi.fn(async (key: string) =>
      key === `models/${FILE}`
        ? { size: 8, stream: new Response('gz bytes').body as ReadableStream<Uint8Array> }
        : undefined,
    ),
  } satisfies ModelBucket;
  return bucket;
}

function routes(bucket: ModelBucket | null = fakeBucket(), trustedProxies?: string) {
  const config = {
    ...testConfig,
    models: {},
    ...(trustedProxies ? { trustedProxies: parseNetworks(trustedProxies) } : {}),
  };
  return modelRoutes(
    {
      config,
      counter: new MemoryCounter(),
      // As createRouteContext does.
      clientIp: (c) => clientIp(c, config.trustedProxies),
    },
    bucket ? { bucket } : {},
  );
}

const from = (ip: string) => ({ headers: { 'x-forwarded-for': ip } });

describe('model downloads from a private bucket (wDz2u6d2)', () => {
  it('redirects to a short-lived signed link, never cached', async () => {
    const bucket = fakeBucket();
    const res = await routes(bucket).request(`/models/${FILE}`, from('203.0.113.5'));
    expect(res.status).toBe(302);
    // The model lives under models/ in the downloads bucket (bbktIlSx)
    expect(res.headers.get('location')).toBe(
      `https://s3.example/m/models/${FILE}?sig=${MODEL_LINK_SECONDS}`,
    );
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(bucket.presign).toHaveBeenCalledWith(`models/${FILE}`, MODEL_LINK_SECONDS);
    expect(MODEL_LINK_SECONDS).toBeLessThanOrEqual(120);
  });

  it('streams the file through the server with ?via=server', async () => {
    const res = await routes().request(`/models/${FILE}?via=server`, from('203.0.113.5'));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('gz bytes');
    expect(res.headers.get('content-type')).toBe('application/gzip');
    expect(res.headers.get('content-length')).toBe('8');
    const missing = await routes().request(`/models/${'b'.repeat(64)}.gz?via=server`);
    expect(missing.status).toBe(404);
    // Only under models/: the bucket's other downloads aren't reachable by this route.
    const bucket = fakeBucket();
    await routes(bucket).request(`/models/${FILE}?via=server`);
    expect(bucket.get).toHaveBeenCalledWith(`models/${FILE}`);
  });

  it('signs only model file names', async () => {
    const bucket = fakeBucket();
    const app = routes(bucket);
    for (const path of ['/models/notes.txt', '/models/../x.gz', `/models/${'A'.repeat(64)}.gz`])
      expect((await app.request(path)).status).toBe(404);
    expect(bucket.presign).not.toHaveBeenCalled();
  });

  it('limits links and downloads through the server per address and day, apart', async () => {
    const app = routes();
    for (let i = 0; i < MODEL_STREAMS_PER_DAY; i++) {
      const res = await app.request(`/models/${FILE}?via=server`, from('203.0.113.5'));
      expect(res.status).toBe(200);
      await res.arrayBuffer();
    }
    expect((await app.request(`/models/${FILE}?via=server`, from('203.0.113.5'))).status).toBe(429);
    // Links still come: they cost no server time.
    for (let i = 0; i < MODEL_LINKS_PER_DAY; i++)
      expect((await app.request(`/models/${FILE}`, from('203.0.113.5'))).status).toBe(302);
    expect((await app.request(`/models/${FILE}`, from('203.0.113.5'))).status).toBe(429);
    // Another address isn't affected.
    expect((await app.request(`/models/${FILE}`, from('203.0.113.6'))).status).toBe(302);
  });

  it('tells clients apart behind the proxies TRUSTED_PROXIES names', async () => {
    // A gateway from the shared range (100.64.0.0/10), which isn't private by default.
    const app = routes(fakeBucket(), '100.64.0.0/10');
    const via = (ip: string) => from(`${ip}, 100.64.0.9`);
    for (let i = 0; i < MODEL_LINKS_PER_DAY; i++)
      expect((await app.request(`/models/${FILE}`, via('203.0.113.5'))).status).toBe(302);
    expect((await app.request(`/models/${FILE}`, via('203.0.113.5'))).status).toBe(429);
    expect((await app.request(`/models/${FILE}`, via('198.51.100.7'))).status).toBe(302);
  });

  it('counts requests without a known address together, not unlimited', async () => {
    const app = routes();
    for (let i = 0; i < MODEL_LINKS_PER_DAY; i++)
      expect((await app.request(`/models/${FILE}`)).status).toBe(302);
    expect((await app.request(`/models/${FILE}`)).status).toBe(429);
  });

  it('is not there without a downloads bucket', async () => {
    expect((await routes(null).request(`/models/${FILE}`)).status).toBe(404);
  });
});

describe('S3 presigned links', () => {
  it('signs a GET in the query, valid for the given seconds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'));
    try {
      const store = new S3Store({
        endpoint: new URL('https://s3.storage.example'),
        bucket: 'downloads-test',
        region: 'eu-1',
        accessKeyId: 'AKIDEXAMPLE',
        secretAccessKey: 'secret',
      });
      const url = new URL(await store.presign(`models/${FILE}`, 120));
      expect(url.origin + url.pathname).toBe(
        `https://s3.storage.example/downloads-test/models/${FILE}`,
      );
      const q = Object.fromEntries(url.searchParams);
      expect(q).toMatchObject({
        'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
        'X-Amz-Credential': 'AKIDEXAMPLE/20261203/eu-1/s3/aws4_request',
        'X-Amz-Date': '20261203T100000Z',
        'X-Amz-Expires': '120',
        'X-Amz-SignedHeaders': 'host',
      });
      expect(q['X-Amz-Signature']).toMatch(/^[0-9a-f]{64}$/);
      // Nothing secret in the link
      expect(url.href).not.toContain('secret');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('downloads bucket config (bbktIlSx)', () => {
  const base = {
    DATABASE_URL: 'x',
    ENSYDO_DATA_KEY: TEST_DATA_KEY,
    ENSYDO_APP_URL: 'https://ensydo.example',
  };
  const files = {
    ENSYDO_FILES_S3_ENDPOINT: 'https://s3.storage.example',
    ENSYDO_FILES_S3_REGION: 'eu-1',
    ENSYDO_FILES_S3_BUCKET: 'files-test',
    ENSYDO_FILES_S3_ACCESS_KEY_ID: 'FILESKEYID',
    ENSYDO_FILES_S3_SECRET_ACCESS_KEY: 'files-secret',
  };

  it('takes what the downloads bucket doesn’t set from the attachments’ bucket', () => {
    const { downloads } = loadConfig({
      ...base,
      ...files,
      ENSYDO_DOWNLOADS_S3_BUCKET: 'downloads-test',
    });
    expect(downloads).toEqual({
      endpoint: new URL('https://s3.storage.example'),
      bucket: 'downloads-test',
      region: 'eu-1',
      accessKeyId: 'FILESKEYID',
      secretAccessKey: 'files-secret',
      sessionToken: undefined,
    });
    const own = loadConfig({
      ...base,
      ...files,
      ENSYDO_DOWNLOADS_S3_BUCKET: 'd',
      ENSYDO_DOWNLOADS_S3_ACCESS_KEY_ID: 'DOWNKEYID',
      ENSYDO_DOWNLOADS_S3_SECRET_ACCESS_KEY: 'down-secret',
    }).downloads;
    expect(own).toMatchObject({ accessKeyId: 'DOWNKEYID', secretAccessKey: 'down-secret' });
  });

  it('refuses a bucket without endpoint or key; none without the bucket', () => {
    expect(() => loadConfig({ ...base, ENSYDO_DOWNLOADS_S3_BUCKET: 'd' })).toThrow(
      /DOWNLOADS_S3_ENDPOINT, (ENSYDO_)?DOWNLOADS_S3_ACCESS_KEY_ID, (ENSYDO_)?DOWNLOADS_S3_SECRET_ACCESS_KEY/,
    );
    const none = loadConfig({ ...base, ...files });
    expect(none.downloads).toBeUndefined();
    expect(none.models).toEqual({});
  });

  it('keeps MODEL_URL next to a downloads bucket: the URL wins for the model', () => {
    const config = loadConfig({
      ...base,
      ...files,
      ENSYDO_DOWNLOADS_S3_BUCKET: 'd',
      ENSYDO_MODEL_URL: 'https://m.example/a',
    });
    expect(config.models).toEqual({ url: 'https://m.example/a' });
    expect(config.downloads?.bucket).toBe('d');
  });
});
