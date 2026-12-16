import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { compress } from 'hono/compress';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Config } from './config';

/**
 * The web app build in `dir`: SvelteKit's version (its build time, `$app/env`'s `version`) from
 * _app/version.json; undefined without one. /api/version reports it, so a page can tell whether
 * the release the server reports is the one it runs: the service worker may still run an older
 * build (telemetry's `ensydo.release`).
 */
export function webBuild(dir: string | undefined): string | undefined {
  if (!dir) return undefined;
  try {
    const v = (
      JSON.parse(readFileSync(join(dir, '_app/version.json'), 'utf8')) as { version?: unknown }
    ).version;
    return typeof v === 'string' ? v : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Where Ask may send from the web app (apps/web lib/ai/providers.ts `WEB_ORIGINS`). For everyone,
 * the flag on or off: a static policy can't follow it. The cost: an injected script could send
 * data out through these APIs with a key of its own; script-src (only our files) is the guard
 * against injected scripts, as for Todoist's.
 */
export const AI_ORIGINS = [
  'https://api.anthropic.com',
  'https://api.openai.com',
  'https://api.mistral.ai',
  'http://localhost:11434',
  'http://127.0.0.1:11434',
  'http://localhost:1234',
  'http://127.0.0.1:1234',
];

/**
 * The Content-Security-Policy for the web app: an injected script could read the decrypted data,
 * so only this origin's files and index.html's inline scripts (by hash) run.
 */
export function contentSecurityPolicy(
  indexHtml: string,
  framedBy = "'none'",
  /** Where search by meaning's model downloads from, if not from here (modelSource) */
  modelSource?: string,
): string {
  const inline = [...indexHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
    (m) => `'sha256-${createHash('sha256').update(m[1]!).digest('base64')}'`,
  );
  return [
    "default-src 'self'",
    // Settings › Import reads a Todoist account in the browser, with the user's token. Send
    // feedback goes to app.ensydo.com from servers that don't take it (send-feedback.svelte.ts).
    // Search by meaning's model, where MODEL_URL or DOWNLOADS_S3_* say (n232y15P, bbktIlSx). Ask's
    // model, straight from the browser with the user's own key (cNWkU9Bm): the named clouds and
    // Ollama / LM Studio on this computer (apps/web lib/ai/providers.ts WEB_ORIGINS, kept in step
    // by its test); "Other" only in the apps.
    `connect-src 'self' https://api.todoist.com https://app.ensydo.com ${AI_ORIGINS.join(' ')}${modelSource ? ` ${modelSource}` : ''}`,
    `script-src 'self' 'wasm-unsafe-eval' ${inline.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    // No form sends anything elsewhere (the app's forms are handled by its scripts).
    "form-action 'self'",
    `frame-ancestors ${framedBy}`,
  ].join('; ');
}

/**
 * Where the app downloads the model from, when it isn't this server: MODEL_URL's origin, or the
 * downloads bucket that /api/models' signed links point to. That bucket is path-style, so its
 * endpoint (e.g. a cloud's whole S3 service) is narrowed to the bucket's path: the app may fetch
 * from our bucket, not send to any other on the same endpoint.
 */
export function modelSource(
  models: Config['models'],
  downloads?: Config['downloads'],
): string | undefined {
  if (models.url) return new URL(models.url).origin;
  if (!downloads) return undefined;
  const path = downloads.endpoint.pathname.replace(/\/+$/, '');
  return `${downloads.endpoint.origin}${path}/${encodeURIComponent(downloads.bucket)}/`;
}

/**
 * The motion lab's stage (apps/web/src/lib/motion-lab): the app in the /motion playground's
 * frame, opened at this address. Only it may be framed, and only by this origin: everything else
 * keeps refusing frames (clickjacking).
 */
export const STAGE_QUERY = 'motion-stage';

/** Sent with every response of the deployed app. */
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

/**
 * Serves the API plus the built SPA from `dir` on one origin. Unknown non-API paths get
 * index.html, so client-side routes work on reload. `https` (the app URL is https): browsers are
 * told to keep to https for a year (HSTS), so nobody on the network can serve them the app over
 * plain http once they've been here.
 */
export function withStatic(
  api: Hono,
  dir: string,
  {
    https = false,
    models = {},
    downloads,
  }: { https?: boolean; models?: Config['models']; downloads?: Config['downloads'] } = {},
): Hono {
  // serveStatic resolves `root` against the working directory.
  const root = relative(process.cwd(), dir) || '.';
  const indexHtml = readFileSync(join(dir, 'index.html'), 'utf8');
  const csp = contentSecurityPolicy(indexHtml, "'none'", modelSource(models, downloads));
  const stageCsp = contentSecurityPolicy(indexHtml, "'self'", modelSource(models, downloads));
  const app = new Hono();
  app.use('*', async (c, next) => {
    await next();
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) c.header(k, v);
    if (https) c.header('Strict-Transport-Security', 'max-age=31536000');
    if (c.res.headers.get('content-type')?.startsWith('text/html')) {
      const stage = c.req.path === '/' && c.req.query(STAGE_QUERY) !== undefined;
      c.header('Content-Security-Policy', stage ? stageCsp : csp);
      if (stage) c.header('X-Frame-Options', 'SAMEORIGIN');
    }
  });
  // Android's Digital Asset Links (routes/passkeys.ts), at the path Android looks at.
  app.get('/.well-known/assetlinks.json', (c) =>
    api.fetch(new Request(new URL('/api/assetlinks.json', c.req.url), c.req.raw)),
  );
  // API answers (sync pulls, lists, JSON errors) gzipped when they're worth it; event streams,
  // attachments (octet-stream ciphertext) and anything already encoded stay as they are.
  app.use('/api/*', compress({ encoding: 'gzip' }));
  app.route('/', api);
  // Search by meaning's model files (MODEL_DIR; named by their hash, so never changing), for the
  // apps too, which load from another origin.
  if (models.dir && !models.url && !downloads) {
    const modelRoot = relative(process.cwd(), models.dir) || '.';
    app.use('/models/*', async (c, next) => {
      await next();
      if (c.res.status !== 200) return;
      c.header('Access-Control-Allow-Origin', '*');
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
    });
    app.get(
      '/models/:file{[0-9a-f]{64}\\.gz}',
      serveStatic({ root: modelRoot, rewriteRequestPath: (p) => p.replace(/^\/models/, '') }),
    );
    app.get('/models/*', (c) => c.text('Not found', 404));
  }
  app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404, { 'Cache-Control': 'no-store' }));
  app.use('*', async (c, next) => {
    await next();
    if (c.res.status === 200 && c.req.path.startsWith('/_app/immutable/')) {
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (!c.res.headers.has('Cache-Control')) {
      c.header('Cache-Control', 'no-cache');
    }
    // A cache in between must not hand the raw copy to everyone either (serveStatic says so
    // only when it sends an encoded one).
    if (c.res.status === 200 && !c.res.headers.has('Vary')) c.header('Vary', 'Accept-Encoding');
    if (notModified(c.req.raw, c.res)) {
      // The browser's copy is current (the shell is `no-cache`, so it asks every time): an empty
      // 304 instead of the whole file again. The file's stream is never read: close it.
      const headers = new Headers(c.res.headers);
      headers.delete('Content-Length');
      await c.res.body?.cancel();
      c.res = undefined;
      c.res = new Response(null, { status: 304, headers });
    }
  });
  // The build's `.br`/`.gz` siblings (precompress.ts, run by the Dockerfile), picked by the
  // browser's Accept-Encoding; the raw file when there are none (a build run by hand).
  app.use('*', serveStatic({ root, precompressed: true }));
  // A missing file (e.g. code of the previous version, asked for by a page still running it)
  // is a 404, not index.html: HTML in place of a script breaks the page, and must not be
  // cached as that script.
  app.get('/_app/*', (c) => c.text('Not found', 404, { 'Cache-Control': 'no-store' }));
  app.get('*', (c, next) => (/\.[a-z0-9]+$/i.test(c.req.path) ? c.text('Not found', 404) : next()));
  // A list's read-only link (/s/<token>#<secret>; /v/ links made earlier, which the page sends on
  // to /s/ with the secret): kept out of search engines, and a chat's link preview says only what
  // any such link is (the server can't know the list's name).
  const viewHtml = viewerHtml(indexHtml);
  const viewPage = (c: Context) =>
    c.html(viewHtml, 200, { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-cache' });
  app.get('/s/*', viewPage);
  app.get('/v/*', viewPage);
  app.get('*', serveStatic({ root, path: 'index.html', precompressed: true }));
  return app;
}

/**
 * Whether a GET for a file can be answered 304: the browser sends back the `Last-Modified` it
 * has, and it's the file's still. An exact match, not "not newer": a rollback to an older image
 * serves older files, which a browser holding the newer one must get again.
 */
function notModified(req: Request, res: Response): boolean {
  if (res.status !== 200 || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
  const lastModified = res.headers.get('Last-Modified');
  const since = req.headers.get('If-Modified-Since');
  // With If-None-Match a client asks by ETag, which these files don't have (RFC 9110 13.1.3).
  if (!lastModified || !since || req.headers.has('If-None-Match')) return false;
  const a = Date.parse(lastModified);
  return !Number.isNaN(a) && a === Date.parse(since);
}

/** What link previews of a read-only link say: the same for every list */
export const VIEW_LINK_PREVIEW = 'A list shared on Ensydo';

/** index.html for a read-only link's page: not indexed, a neutral preview. */
export function viewerHtml(indexHtml: string): string {
  const meta = [
    '<meta name="robots" content="noindex, nofollow" />',
    `<meta property="og:title" content="${VIEW_LINK_PREVIEW}" />`,
    '<meta property="og:site_name" content="Ensydo" />',
    '<meta property="og:type" content="website" />',
    `<meta name="twitter:title" content="${VIEW_LINK_PREVIEW}" />`,
  ].join('');
  return indexHtml.replace('</head>', `${meta}</head>`);
}
