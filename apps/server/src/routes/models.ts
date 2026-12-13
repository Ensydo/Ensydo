import { Hono } from 'hono';
import { SharedLimiter } from '../limits';
import { S3Store } from '../storage';
import type { RouteContext } from './context';

/**
 * How long a signed link to a model file works: the app follows it at once (a redirect). It can
 * be used again within that time, so the limits below count links, not downloads.
 */
export const MODEL_LINK_SECONDS = 60;

/**
 * Signed links per address and day. A device takes one per file (three for the model today),
 * again after its browser drops the cache or for a new model. Generous, as many phones share one
 * IPv4 address behind their carrier's NAT; a link costs only the bucket's egress.
 */
export const MODEL_LINKS_PER_DAY = 200;

/**
 * Downloads through this server (`?via=server`) per address and day: each keeps the instance
 * busy for as long as the download takes, so only a few, for devices that can't reach the bucket.
 */
export const MODEL_STREAMS_PER_DAY = 12;

const DAY = 24 * 60 * 60_000;

/** What the route needs of the model's bucket (S3Store; tests pass a fake). */
export interface ModelBucket {
  presign(key: string, seconds: number): Promise<string>;
  get(key: string): Promise<{ size: number; stream: ReadableStream<Uint8Array> } | undefined>;
}

/** Where the model files are in the downloads bucket: `models/<sha256>.gz` (bbktIlSx). */
const MODEL_PREFIX = 'models/';

/**
 * Search by meaning's model from the private downloads bucket (DOWNLOADS_S3_*, wDz2u6d2,
 * bbktIlSx), under MODEL_PREFIX: the apps download `/api/models/<sha256>.gz`
 * (InstanceInfo.models), which redirects to a signed link to the bucket, valid for
 * MODEL_LINK_SECONDS. Nobody can link the files from elsewhere or download them in a loop past
 * the limits per address, and the bytes don't pass through this server.
 * `?via=server`: the file streamed through this server instead, for a device that can't reach
 * the bucket (a blocked host, a bucket without CORS); the bucket is in the same region, so that
 * costs no egress, only the instance's time. No account needed: apps in local mode use it too.
 * 404 when the server has no downloads bucket.
 */
export function modelRoutes(
  { config, counter, clientIp }: Pick<RouteContext, 'config' | 'counter' | 'clientIp'>,
  deps: { bucket?: ModelBucket } = {},
) {
  const s3 = config.downloads;
  const bucket = deps.bucket ?? (s3 ? new S3Store(s3) : null);
  const links = new SharedLimiter(counter, 'model-links', MODEL_LINKS_PER_DAY, DAY);
  const streams = new SharedLimiter(counter, 'model-streams', MODEL_STREAMS_PER_DAY, DAY);

  return new Hono().get('/models/:file{[0-9a-f]{64}\\.gz}', async (c) => {
    if (!bucket) return c.json({ error: 'not_found' }, 404);
    // Requests without a known address share one count rather than none.
    const ip = clientIp(c) ?? 'unknown';
    const key = MODEL_PREFIX + c.req.param('file');
    c.header('Cache-Control', 'no-store');
    if (c.req.query('via') !== 'server') {
      if (!(await links.take(ip))) return c.json({ error: 'too_many_requests' }, 429);
      return c.redirect(await bucket.presign(key, MODEL_LINK_SECONDS), 302);
    }
    if (!(await streams.take(ip))) return c.json({ error: 'too_many_requests' }, 429);
    const file = await bucket.get(key);
    if (!file) return c.json({ error: 'not_found' }, 404);
    return c.body(file.stream, 200, {
      'Content-Type': 'application/gzip',
      // The bucket always says; without it the body ends when the stream does.
      ...(Number.isFinite(file.size) && file.size > 0
        ? { 'Content-Length': String(file.size) }
        : {}),
    });
  });
}
