import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AwsV4Signer } from 'aws4fetch';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { DiskStore, S3Store, type FileStore } from '../src/storage';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'ensydo-storage-'));
  dirs.push(d);
  return d;
};

const text = async (s: ReadableStream<Uint8Array>) => new Response(s).text();

/**
 * What every store does; S3 against a real server only with TEST_S3_ENDPOINT
 * (docs/architecture.md, Attachments).
 */
function behaves(name: string, make: () => Promise<FileStore>) {
  it(`${name}: puts, gets, copies and deletes by key`, async () => {
    const store = await make();
    const upload = join(tmp(), 'upload');
    writeFileSync(upload, 'ciphertext');
    await store.put('space-a/file-1', upload, 10);
    const got = await store.get('space-a/file-1');
    expect(got?.size).toBe(10);
    expect(await text(got!.stream)).toBe('ciphertext');
    expect(await store.get('space-a/nope')).toBeUndefined();

    expect(await store.copy('space-a/file-1', 'space-b/file-1')).toBe(true);
    expect(await text((await store.get('space-b/file-1'))!.stream)).toBe('ciphertext');
    expect(await store.copy('space-a/nope', 'space-b/nope')).toBe(false);

    await store.delete('space-a/file-1');
    await store.delete('space-a/file-1');
    expect(await store.get('space-a/file-1')).toBeUndefined();
    expect(await store.get('space-b/file-1')).toBeDefined();
  });

  it(`${name}: streams a 50 MB file, under a key with !'()*`, async () => {
    const store = await make();
    const upload = join(tmp(), 'upload');
    const data = randomBytes(50 * 1024 * 1024);
    writeFileSync(upload, data);
    await store.put("space-a/big!'()*", upload, data.length);
    const got = await store.get("space-a/big!'()*");
    expect(got?.size).toBe(data.length);
    const back = Buffer.from(await new Response(got!.stream).arrayBuffer());
    expect(back.equals(data)).toBe(true);
    expect(await store.copy("space-a/big!'()*", "space-b/big!'()*")).toBe(true);
    await store.delete("space-a/big!'()*");
    await store.delete("space-b/big!'()*");
    expect(await store.get("space-b/big!'()*")).toBeUndefined();
  });
}

describe('file stores', () => {
  behaves('disk', async () => new DiskStore(tmp()));

  const endpoint = process.env.TEST_S3_ENDPOINT;
  if (endpoint)
    behaves('S3', async () => {
      const store = new S3Store({
        endpoint: new URL(endpoint),
        bucket: `ensydo-test-${Date.now()}`,
        region: process.env.TEST_S3_REGION ?? 'us-east-1',
        accessKeyId: process.env.TEST_S3_ACCESS_KEY_ID ?? '',
        secretAccessKey: process.env.TEST_S3_SECRET_ACCESS_KEY ?? '',
      });
      // CreateBucket: the bucket's own URL (the key's part is empty).
      const res = await (
        store as unknown as { request(method: string, key: string): Promise<Response> }
      ).request('PUT', '');
      expect(res.status, await res.text()).toBe(200);
      return store;
    });

  // Search by meaning's model from the private downloads bucket, under models/ (routes/models.ts,
  // wDz2u6d2, bbktIlSx): the slash in the key must survive signing.
  if (endpoint)
    it('S3: a presigned link downloads without the key; a changed one is refused', async () => {
      const store = new S3Store({
        endpoint: new URL(endpoint),
        bucket: `ensydo-test-downloads-${Date.now()}`,
        region: process.env.TEST_S3_REGION ?? 'us-east-1',
        accessKeyId: process.env.TEST_S3_ACCESS_KEY_ID ?? '',
        secretAccessKey: process.env.TEST_S3_SECRET_ACCESS_KEY ?? '',
      });
      const made = await (
        store as unknown as { request(method: string, key: string): Promise<Response> }
      ).request('PUT', '');
      expect(made.status, await made.text()).toBe(200);
      const upload = join(tmp(), 'model');
      writeFileSync(upload, 'model bytes');
      const key = `models/${'a'.repeat(64)}.gz`;
      await store.put(key, upload, 11);

      const link = await store.presign(key, 120);
      const got = await fetch(link);
      expect(got.status).toBe(200);
      expect(await got.text()).toBe('model bytes');
      const plain = await fetch(link.split('?')[0]!);
      expect(plain.status).toBe(403);
      await plain.arrayBuffer();
      const changed = await fetch(link.replace(/(X-Amz-Expires=)120/, '$1999'));
      expect(changed.status).toBe(403);
      await changed.arrayBuffer();
      await store.delete(key);
    });
});

describe('S3 signing', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('matches the GET Object example in the AWS docs (sig-v4-header-based-auth)', async () => {
    const signer = new AwsV4Signer({
      method: 'GET',
      url: 'https://examplebucket.s3.amazonaws.com/test.txt',
      headers: {
        range: 'bytes=0-9',
        'x-amz-content-sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      },
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      service: 's3',
      region: 'us-east-1',
      datetime: '20130524T000000Z',
      allHeaders: true,
    });
    expect(await signer.authHeader()).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  /** The requests an S3Store sends, at a fixed time, with fetch answering `statuses` in turn. */
  function recorded(statuses: number[] = [], sessionToken?: string) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-24T01:02:03Z'));
    const sent: Request[] = [];
    vi.stubGlobal('fetch', async (req: Request) => {
      sent.push(req);
      await req.arrayBuffer();
      return new Response('', { status: statuses.shift() ?? 200 });
    });
    const store = new S3Store({
      endpoint: new URL('https://s3.example.com/base/'),
      bucket: 'todo-files',
      region: 'eu-central-1',
      accessKeyId: 'AKIDEXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      sessionToken,
    });
    return { store, sent };
  }
  const credential =
    'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261024/eu-central-1/s3/aws4_request';

  // Known answers from the hand-written signer that ran against RustFS before aws4fetch.
  it('signs get, delete and copy as before', async () => {
    const { store, sent } = recorded();
    await store.get('sp-1/f-1');
    await store.delete('sp-1/f-1');
    await store.copy('sp-1/f-1', 'sp-2/f-1');
    expect(sent.map((r) => [r.method, r.url, r.headers.get('authorization')])).toEqual([
      [
        'GET',
        'https://s3.example.com/base/todo-files/sp-1/f-1',
        `${credential}, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=987d015a348a463330bd55011b2af7df088e84c625564a1f72d758a740f71973`,
      ],
      [
        'DELETE',
        'https://s3.example.com/base/todo-files/sp-1/f-1',
        `${credential}, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=6ea9b2f3cd3f9686e790069461bd1b89214ec3cc1422b81a75562130d26ac80a`,
      ],
      [
        'PUT',
        'https://s3.example.com/base/todo-files/sp-2/f-1',
        `${credential}, SignedHeaders=host;x-amz-content-sha256;x-amz-copy-source;x-amz-date, Signature=ab73fd6ba0f128d5614ed1fdf192117f976aeedc5591c19f4d161830bb3d2eb5`,
      ],
    ]);
    expect(sent[2]!.headers.get('x-amz-copy-source')).toBe('/todo-files/sp-1/f-1');
    expect(sent[0]!.headers.get('x-amz-content-sha256')).toBe('UNSIGNED-PAYLOAD');
  });

  it("encodes !'()* in keys", async () => {
    const { store, sent } = recorded();
    await store.copy("sp/a!b'(c)*", "sp/d!e'(f)*");
    expect(sent[0]!.url).toBe('https://s3.example.com/base/todo-files/sp/d%21e%27%28f%29%2A');
    expect(sent[0]!.headers.get('x-amz-copy-source')).toBe('/todo-files/sp/a%21b%27%28c%29%2A');
  });

  it('sends the session token, signed', async () => {
    const { store, sent } = recorded([], 'token-1');
    await store.delete('sp-1/f-1');
    expect(sent[0]!.headers.get('x-amz-security-token')).toBe('token-1');
    expect(sent[0]!.headers.get('authorization')).toContain(
      'SignedHeaders=host;x-amz-content-sha256;x-amz-date;x-amz-security-token,',
    );
  });

  it('tries an upload again after a 503, with the whole body', async () => {
    const { store, sent } = recorded([503]);
    const upload = join(tmp(), 'upload');
    writeFileSync(upload, 'ciphertext');
    await store.put('sp-1/f-1', upload, 10);
    expect(sent.map((r) => r.method)).toEqual(['PUT', 'PUT']);
  });
});
