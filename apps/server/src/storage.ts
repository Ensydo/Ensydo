import { AwsClient } from 'aws4fetch';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import type { FilesConfig, S3Config } from './config';

/**
 * Where attachments (ciphertext) are kept, by key `<space>/<file>`: FILES_DIR on the server's
 * disk, or an S3-compatible bucket (FILES_S3_*), which several server instances share. Uploads
 * are first written to a local file under FILES_DIR (counted and limited there), then `put`.
 */
export interface FileStore {
  /** Moves a finished upload (a local file of `size` bytes) to `key`. */
  put(key: string, localPath: string, size: number): Promise<void>;
  get(key: string): Promise<{ size: number; stream: ReadableStream<Uint8Array> } | undefined>;
  /** False when `from` doesn't exist. */
  copy(from: string, to: string): Promise<boolean>;
  delete(key: string): Promise<void>;
}

export class DiskStore implements FileStore {
  constructor(private readonly dir: string) {}

  private path = (key: string) => join(this.dir, ...key.split('/'));

  async put(key: string, localPath: string) {
    await mkdir(dirname(this.path(key)), { recursive: true });
    await rename(localPath, this.path(key));
  }

  async get(key: string) {
    const path = this.path(key);
    const size = (await stat(path).catch(() => null))?.size;
    if (size === undefined) return undefined;
    return { size, stream: Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array> };
  }

  async copy(from: string, to: string) {
    await mkdir(dirname(this.path(to)), { recursive: true });
    // Through a temporary name, so a half-copied file is never there under its key.
    const partial = `${this.path(to)}.${process.pid}.${Date.now()}.partial`;
    try {
      await copyFile(this.path(from), partial);
      await rename(partial, this.path(to));
      return true;
    } catch (err) {
      await rm(partial, { force: true });
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw err;
    }
  }

  async delete(key: string) {
    await rm(this.path(key), { force: true });
  }
}

/** RFC 3986 encoding of one path segment, as SigV4 wants it (`encodeURIComponent` leaves `!'()*`). */
const segment = (s: string) =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** Tries per request: server errors and throttling (5xx, 429) are tried again with a backoff. */
const TRIES = 3;

/** An S3-compatible bucket (AWS, Cloudflare R2, MinIO, ...), path-style, signed with SigV4 (aws4fetch). */
export class S3Store implements FileStore {
  private readonly client: AwsClient;

  constructor(private readonly cfg: S3Config) {
    this.client = new AwsClient({
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      sessionToken: cfg.sessionToken,
      service: 's3',
      region: cfg.region,
    });
  }

  private url(key: string) {
    const path = [this.cfg.bucket, ...key.split('/')].map(segment).join('/');
    return new URL(`${this.cfg.endpoint.pathname.replace(/\/+$/, '')}/${path}`, this.cfg.endpoint);
  }

  /**
   * A signed request; the payload isn't hashed (UNSIGNED-PAYLOAD), so uploads stream. `body`
   * makes a fresh stream for each try.
   */
  private async request(
    method: string,
    key: string,
    init: { headers?: Record<string, string>; body?: () => ReadableStream<Uint8Array> } = {},
  ) {
    for (let i = 1; ; i++) {
      const body = init.body?.();
      const signed = await this.client.sign(this.url(key), {
        method,
        headers: { ...init.headers, 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD' },
        body,
        ...(body ? { duplex: 'half' } : {}),
      } as RequestInit);
      const res = await fetch(signed);
      if (i === TRIES || (res.status < 500 && res.status !== 429)) return res;
      await res.arrayBuffer().catch(() => {});
      await new Promise((r) => setTimeout(r, 100 * 4 ** (i - 1) * (0.5 + Math.random())));
    }
  }

  private async fail(res: Response, what: string): Promise<never> {
    const text = await res.text().catch(() => '');
    throw new Error(`S3 ${what} failed: ${res.status} ${text.slice(0, 200)}`);
  }

  async put(key: string, localPath: string, size: number) {
    const res = await this.request('PUT', key, {
      headers: { 'content-length': String(size) },
      body: () => Readable.toWeb(createReadStream(localPath)) as ReadableStream<Uint8Array>,
    });
    if (!res.ok) await this.fail(res, 'put');
    await res.arrayBuffer();
    await rm(localPath, { force: true });
  }

  async get(key: string) {
    const res = await this.request('GET', key);
    if (res.status === 404) {
      await res.arrayBuffer();
      return undefined;
    }
    if (!res.ok || !res.body) return this.fail(res, 'get');
    return { size: Number(res.headers.get('content-length')), stream: res.body };
  }

  async copy(from: string, to: string) {
    const source = [this.cfg.bucket, ...from.split('/')].map(segment).join('/');
    const res = await this.request('PUT', to, { headers: { 'x-amz-copy-source': `/${source}` } });
    if (res.status === 404) {
      await res.arrayBuffer();
      return false;
    }
    if (!res.ok) await this.fail(res, 'copy');
    // A copy can fail with a 200 whose body is an error.
    const body = await res.text();
    if (body.includes('<Error>')) throw new Error(`S3 copy failed: ${body.slice(0, 200)}`);
    return true;
  }

  /**
   * A presigned GET of `key` (SigV4 in the query) that the bucket accepts for `seconds`: the
   * holder downloads it without our credentials. Expiry only gates the request's start, so a
   * slow download that started in time finishes.
   */
  async presign(key: string, seconds: number): Promise<string> {
    const url = this.url(key);
    url.searchParams.set('X-Amz-Expires', String(seconds));
    const signed = await this.client.sign(url, { method: 'GET', aws: { signQuery: true } });
    return signed.url;
  }

  async delete(key: string) {
    const res = await this.request('DELETE', key);
    if (!res.ok && res.status !== 404) await this.fail(res, 'delete');
    await res.arrayBuffer();
  }
}

const stores = new WeakMap<FilesConfig, FileStore>();

/** The store a files config describes (one per config). */
export function storeOf(cfg: FilesConfig): FileStore {
  let store = stores.get(cfg);
  if (!store) stores.set(cfg, (store = cfg.s3 ? new S3Store(cfg.s3) : new DiskStore(cfg.dir)));
  return store;
}
