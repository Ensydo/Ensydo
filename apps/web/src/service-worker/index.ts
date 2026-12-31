// Caches the app shell so the installed app opens offline. API calls always go to the
// network: the data lives in IndexedDB, not in this cache.
import { self } from '$app/service-worker';
import { assets, immutable } from '$app/manifest';
import { version } from '$app/env';
import type { InvitationPushData, ReminderPush, ReminderPushData } from '@ensydo/kernel';
import {
  markNotificationSeen,
  onNotificationClick,
  openTask,
  showInvitation,
  showReminder,
  type ActivityData,
} from './push';
import { reportError, reportUncaught } from './report';
import { isAddress, isTagAddress } from '../lib/addresses';
import { MODEL_CACHE } from '../lib/meaning/model';

const CACHE = `shell-${version}`;
const SHELL = '/';
/**
 * How many of the app's other addresses a new version answers from the cache too (the newest;
 * Chromium refuses a few hundred rules).
 */
const KEEP_ADDRESSES = 40;
/**
 * OCR's files (lib/ocr.ts: Tesseract's worker and core, the language models, ~6 MB): not
 * installed with the rest, the page puts them in OCR_CACHE in the background (`fetchOcrFiles`),
 * which outlives versions (their names change only with their contents).
 */
const OCR_FILE =
  /\/(?:worker\.min|tesseract-core-simd-lstm\.wasm|(?:eng|deu)\.traineddata(?:\.gz)?)[.-][\w-]+\.(?:js|bin)$/;
const OCR_CACHE = 'ocr';
/**
 * Search by meaning's runtime (ONNX Runtime's WASM, ~15 MB; lib/meaning/embed.worker.ts): never
 * installed with the app, only fetched by devices that use it, which keep it with the model.
 */
const ORT_FILE = /\/ort-wasm-simd-threaded[.-][\w-]+\.wasm$/;
/**
 * Files cached after install, in the background (Mermaid's chunks, ~1.5 MB gz: diagrams work
 * offline, but a first install doesn't wait for them, Wg6OcCgl). dev/later-files.ts writes the
 * list into the built worker; in dev or an unpatched build it's empty and all come at install.
 */
const LATER_JSON: string = '__LATER_FILES__';
const LATER: string[] = LATER_JSON.startsWith('[') ? (JSON.parse(LATER_JSON) as string[]) : [];
const PRECACHE = [
  // The manifest's paths come without the leading slash, LATER's with it (XHNK3oSe: the
  // comparison never matched, and every install fetched the later files too).
  ...immutable
    .map((f) => f.path)
    .filter(
      (p) => !LATER.includes(`/${p.replace(/^\//, '')}`) && !OCR_FILE.test(p) && !ORT_FILE.test(p),
    ),
  ...assets.map((f) => f.path),
];

/**
 * The files of LATER this version's cache lacks, one after the other (gentle on a phone's
 * connection). Offline or any failure stops quietly: the page asks again on its next start.
 */
async function cacheLater() {
  try {
    const cache = await caches.open(CACHE);
    for (const file of LATER) {
      if (await cache.match(file)) continue;
      await cache.add(file);
    }
  } catch {
    // Asked again next start.
  }
}

/** What an older version cached of LATER, copied over: same hashed names, no download again */
async function copyLater() {
  const cache = await caches.open(CACHE);
  for (const file of LATER) {
    if (await cache.match(file)) continue;
    const hit = await caches.match(file);
    if (hit) await cache.put(file, hit.clone());
  }
}

/**
 * The open pages and the version each runs (client ID → version), as they said at their start
 * (update.ts): one JSON answer in a cache of its own, which outlives versions (and this worker,
 * which the browser stops when idle).
 */
const PAGES = 'pages';
const PAGES_KEY = '/pages.json';

type Pages = Record<string, string>;

async function readPages(): Promise<Pages> {
  const hit = await caches.match(PAGES_KEY, { cacheName: PAGES });
  try {
    return hit ? ((await hit.json()) as Pages) : {};
  } catch {
    return {};
  }
}

async function writePages(pages: Pages) {
  await (await caches.open(PAGES)).put(PAGES_KEY, Response.json(pages));
}

/**
 * Whether this version's cache still has its page. A version before LvfQ3dSJ may have deleted the
 * cache while this one waited to take over, after `checkInstalled`: its `tidy`, on a page's start,
 * takes the page every time (whatever else it leaves).
 */
const hasShell = async () => !!(await caches.match(SHELL, { cacheName: CACHE }));

/**
 * A page said which version it runs: noted, then what an older version's worker took from this
 * one's cache is fetched again, then older versions tidied up after.
 */
async function started(client: string, version: string) {
  await writePages({ ...(await readPages()), [client]: version });
  // (Offline, or another version on the server by now: again at the next start.)
  if (!(await hasShell())) await checkInstalled().catch(() => {});
  await tidy();
}

/**
 * Clears up after older versions. An older version's cache goes once no open page runs it; while
 * one does, it keeps only what that page may still load and this version lacks (its hashed
 * files: the same name in this cache is the same file). Never its shell or its other files,
 * which a start would otherwise get from it (the static routes and `caches.match` look in every
 * cache). An open page that never said its version (one of a version before this, or a page
 * that hasn't got to it yet) keeps them all.
 */
async function tidy() {
  // Not while another version installs: its cache isn't an older one's, and no page runs it yet
  // (LvfQ3dSJ). The next start of a page tidies up.
  if (self.registration.installing || self.registration.waiting) return;
  // Not while this version's own files are gone either: an older version's are what the app opens
  // from until they're back (`started`).
  if (!(await hasShell())) return;
  const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const pages = await readPages();
  const live: Pages = {};
  let unknown = false;
  for (const { id } of open) {
    if (pages[id]) live[id] = pages[id];
    else unknown = true;
  }
  if (Object.keys(live).length !== Object.keys(pages).length) await writePages(live);
  const older = (await caches.keys()).filter((k) => k.startsWith('shell-') && k !== CACHE);
  if (!older.length) return;
  const needed = new Set(Object.values(live).map((v) => `shell-${v}`));
  const have = new Set(
    (await (await caches.open(CACHE)).keys()).map((r) => new URL(r.url).pathname),
  );
  for (const name of older) {
    if (!unknown && !needed.has(name)) {
      await caches.delete(name);
      continue;
    }
    const cache = await caches.open(name);
    for (const req of await cache.keys()) {
      const { pathname } = new URL(req.url);
      if (!pathname.startsWith('/_app/immutable/') || have.has(pathname)) await cache.delete(req);
    }
  }
}

reportUncaught();

/**
 * The app shell: this version's, else any version's (an older worker answering while a new one
 * has just deleted its cache), else the network. A failed network with nothing cached is reported.
 */
async function shell(req: Request | string): Promise<Response> {
  const hit = (await caches.match(SHELL, { cacheName: CACHE })) ?? (await caches.match(SHELL));
  if (hit) return hit;
  try {
    return await fetch(req);
  } catch (err) {
    reportError('shell', err);
    throw err;
  }
}

/**
 * What the browser answers from the cache without starting this worker (Static Routing API,
 * Chromium 123+ incl. Brave): starting it took up to a second (the telemetry, `app start`'s
 * html with the worker: p50 39 ms, p90 1011 ms; without one p90 186 ms). The app's start (`/`,
 * no query: links with one, the share target and the motion stage need the handler below) and
 * its immutable files. A miss goes to the network, as the handler would.
 */
const ROUTES = [
  {
    condition: { requestMode: 'navigate', urlPattern: { pathname: '/', search: '' } },
    source: 'cache',
  },
  { condition: { urlPattern: { pathname: '/_app/immutable/*' } }, source: 'cache' },
];

type RouterInstallEvent = ExtendableEvent & { addRoutes?: (rules: unknown) => Promise<void> };

/**
 * Puts the shell under one of the app's addresses (a list, a task, …), so the next version
 * answers it from the cache too: browsers reopen a tab at the address it was showing (Brave on
 * phones nearly always, per the telemetry), which ROUTES' `/` doesn't match. The routes can only
 * be set while a version installs, so this version's handler goes on answering it.
 */
async function remember(pathname: string) {
  if (!isAddress(pathname) || isTagAddress(pathname)) return;
  const cache = await caches.open(CACHE);
  const hit = await cache.match(SHELL);
  if (hit) await cache.put(pathname, hit);
}

/**
 * The addresses remembered so far (the newest KEEP_ADDRESSES, by older versions or by this one
 * installing again), under this version's shell, each with a static route of its own. Only ones in this version's cache get a route: an
 * address it doesn't have goes to the handler, so a start at a new address works offline. After
 * ROUTES, by themselves: a refused rule mustn't cost the start's own route.
 */
async function addressRoutes(event: RouterInstallEvent) {
  if (!event.addRoutes) return;
  const paths = new Set<string>();
  for (const name of await caches.keys()) {
    if (!name.startsWith('shell-')) continue;
    const cache = await caches.open(name);
    for (const req of await cache.keys()) {
      const url = new URL(req.url);
      // (Remembered by an older version.)
      if (isTagAddress(url.pathname)) {
        await cache.delete(req);
        continue;
      }
      if (url.search || !isAddress(url.pathname)) continue;
      paths.delete(url.pathname);
      paths.add(url.pathname);
    }
  }
  const keep = [...paths].slice(-KEEP_ADDRESSES);
  const cache = await caches.open(CACHE);
  const hit = await cache.match(SHELL);
  if (!hit || !keep.length) return;
  await Promise.all(keep.map((p) => cache.put(p, hit.clone())));
  await event.addRoutes(
    keep.map((pathname) => ({
      condition: { requestMode: 'navigate', urlPattern: { pathname, search: '' } },
      source: 'cache',
    })),
  );
}

/**
 * This version's files into its cache, its page last. While a release replaces another, both may
 * answer: the older one's page under this version's name would start that one until the next
 * release, so then the install fails (LvfQ3dSJ). The browser tries again at the next look for a
 * new version; until then the version before goes on.
 */
async function cacheFiles(files = PRECACHE) {
  const cache = await caches.open(CACHE);
  await cache.addAll(files);
  const page = await fetch(SHELL, { cache: 'no-cache' });
  if (!page.ok || !(await page.clone().text()).includes(version))
    throw new Error("not this version's page");
  await cache.put(SHELL, page);
}

/**
 * Whether every file is still there: a version before this one may delete the cache, or files in
 * it, while it fills (`tidy` before LvfQ3dSJ, on a page's start), and the app would no longer open
 * offline. What's gone is fetched again, twice at most; then the install fails. Taken after this
 * check, it's fetched again on a page's start (`started`).
 */
async function checkInstalled() {
  for (let left = 2; ; left--) {
    const cached = await (await caches.open(CACHE)).keys();
    const have = new Set(cached.map((r) => new URL(r.url).pathname));
    const gone = [SHELL, ...PRECACHE].filter(
      (p) => !have.has(new URL(p, self.location.origin).pathname),
    );
    if (!gone.length) return;
    if (!left) throw new Error('the cache is gone');
    await cacheFiles(gone.filter((p) => p !== SHELL));
  }
}

self.addEventListener('install', (event) => {
  const ev = event as RouterInstallEvent;
  const routes = ev.addRoutes?.(ROUTES).catch((err: unknown) => {
    reportError('routes', err);
  });
  event.waitUntil(
    Promise.all([
      routes,
      cacheFiles()
        .then(() =>
          copyLater().catch((err: unknown) => {
            reportError('later copy', err);
          }),
        )
        .then(() => routes)
        .then(() =>
          addressRoutes(ev).catch((err: unknown) => {
            reportError('address routes', err);
          }),
        )
        .then(checkInstalled)
        .then(() => self.skipWaiting()),
    ]),
  );
});

// The address an open page shows (update.ts), when it goes to the background.
self.addEventListener('message', (event) => {
  const msg = event.data as { type?: string; pathname?: unknown; version?: unknown } | null;
  if (msg?.type === 'address' && typeof msg.pathname === 'string')
    event.waitUntil(remember(msg.pathname));
  // The page is idle (+layout.svelte): time for the files after install.
  else if (msg?.type === 'later') event.waitUntil(cacheLater());
  // A page started (update.ts): which version it runs.
  else if (
    msg?.type === 'page' &&
    typeof msg.version === 'string' &&
    event.source instanceof Client
  )
    event.waitUntil(
      started(event.source.id, msg.version).catch((err: unknown) => {
        reportError('tidy', err);
      }),
    );
});

/**
 * Takes over the open pages at once, so the next start opens this version, but leaves the older
 * versions' files a page still runs (`tidy`): such a page goes on working (its lazy parts load)
 * and reloads only when it comes back after a long time away (update.ts). Reloading them at once
 * cost a second start right after most starts following a release (4xV0Ca4a).
 */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) => !k.startsWith('shell-') && k !== OCR_CACHE && k !== PAGES && k !== MODEL_CACHE,
            )
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => tidy())
      .catch((err: unknown) => {
        reportError('tidy', err);
      })
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate' && url.pathname === '/share') {
    // Shared content (Web Share Target) is in the query string: answer from the cache, never
    // send it to the server. The app reads it from the URL.
    event.respondWith(shell(SHELL));
    return;
  }
  if (req.mode === 'navigate' && url.pathname === '/' && url.searchParams.has('motion-stage')) {
    // The motion lab's stage in the /motion playground's frame: from the server, whose answer
    // allows that frame (the cached shell's headers refuse every frame).
    return;
  }
  if (req.mode === 'navigate') {
    // The cached shell: it's this worker's version, and opening it costs no round trip. The
    // browser looks for a new worker on every navigation anyway; a new one takes over, and the
    // page goes on as it is until a later reload (update.ts).
    event.respondWith(shell(req));
    if (!url.search) event.waitUntil(remember(url.pathname));
    return;
  }
  // Not cached, and offline: the page sees a failed request (as without a worker), and the
  // worker no rejection it doesn't handle.
  event.respondWith(
    caches.match(req).then((hit) => hit ?? fetch(req).catch(() => Response.error())),
  );
});

self.addEventListener('push', (event) => {
  let msg: ReminderPushData | InvitationPushData | null = null;
  try {
    msg = event.data?.json() as ReminderPushData | InvitationPushData;
  } catch {
    // Not ours.
  }
  if (msg?.type === 'reminder') event.waitUntil(showReminder(msg));
  else if (msg?.type === 'invitation') event.waitUntil(showInvitation());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const msg = event.notification.data as ReminderPush | ActivityData | InvitationPushData | null;
  if (msg?.type === 'reminder')
    // One after the other: each opens the local data on its own.
    event.waitUntil(onNotificationClick(event.action, msg).then(() => markNotificationSeen(msg)));
  // Activity (lib/activity.ts, shown by an open tab): that tab, with the task (if about one).
  else if (msg?.type === 'activity')
    event.waitUntil(openTask(msg).then(() => markNotificationSeen(msg)));
  // An invitation: the app, whose banner says who it's from.
  else if (msg?.type === 'invitation') event.waitUntil(openTask({}));
});

// Swiped away (not closed by the app): seen too, so other devices drop theirs.
self.addEventListener('notificationclose', (event) => {
  const msg = event.notification.data as ReminderPush | ActivityData | null;
  if (msg?.type === 'reminder' || msg?.type === 'activity')
    event.waitUntil(markNotificationSeen(msg));
});
