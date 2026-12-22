import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

/**
 * The file an `app://local/…` request gets from the web build in `root`: the file at that path,
 * or index.html for the app's own routes (/l/…, /settings, …), like the server's static.ts. Null
 * for a path that would leave `root`, or a missing file with an extension (a stale asset).
 */
export function resolveAsset(root: string, url: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
  const file = normalize(join(root, path));
  if (file !== root && !file.startsWith(root.endsWith(sep) ? root : root + sep)) return null;
  if (existsSync(file) && statSync(file).isFile()) return file;
  if (extname(path)) return null;
  return join(root, 'index.html');
}

/**
 * The Content-Security-Policy of the app's pages: like the web app's (the server's
 * static_files.rs), only the bundle's own scripts and index.html's inline ones (by hash) run.
 * Unlike there, the API is another origin, chosen by the user: fetches may go to any server.
 * Pictures and sound come from the app or from files opened on the device, so nothing a task
 * holds makes the app ask another server for one.
 */
export function contentSecurityPolicy(inlineHashes: string[]): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${inlineHashes.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self' https: http:",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** The content types of the web build's files (with nosniff, a script must say it's one). */
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  // WebAssembly.instantiateStreaming needs it.
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.txt': 'text/plain; charset=utf-8',
};

/** Files only ever read as bytes (pdf.js' fonts, the OCR data, db-version): no type of their own. */
export const UNTYPED = new Set(['', '.bin', '.pfb']);

export const contentType = (file: string) =>
  TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';

/** The extensions in `files` with no type of their own, which scripts/build.ts refuses. */
export const untypedExtensions = (files: string[]) => [
  ...new Set(
    files
      .map((f) => extname(f).toLowerCase())
      .filter((ext) => !(ext in TYPES) && !UNTYPED.has(ext)),
  ),
];

/**
 * The response for a file of the web build: read straight from the disk, with its type and the
 * page's headers. Not `net.fetch(file://…)`, which made every one of the start's ~220 files a
 * second request through the network stack (several times slower: nVNkpaYA, dev/start-bench.ts).
 */
export async function serveFile(file: string, headers: Record<string, string>): Promise<Response> {
  let body: Uint8Array<ArrayBuffer>;
  try {
    body = await readFile(file);
  } catch {
    return new Response('Not found', { status: 404 });
  }
  return new Response(body, {
    headers: { ...headers, 'Content-Type': contentType(file) },
  });
}
