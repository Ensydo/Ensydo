import type { Worker as Tesseract } from 'tesseract.js';

/**
 * Text in pictures and scanned pages, read on the device (lIxlBTvj): Tesseract.js (Apache-2.0)
 * in its own worker, English and German (`best_int` models), fully offline. Its files (the
 * worker, the SIMD core with its wasm inside, the two language models: ~5.8 MB compressed) are
 * bundled like the app's other files, hashed names and all: the Android, desktop and extension
 * builds carry them, and on the web the service worker fetches them in the background
 * (`fetchOcrFiles`), never at start. Loaded only when a file is read, never in the start bundle.
 */
export const OCR_FILES = {
  worker: () => import('tesseract.js/dist/worker.min.js?url').then((m) => m.default),
  core: () =>
    import('tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url').then((m) => m.default),
  eng: () =>
    import('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url').then((m) => m.default),
  deu: () =>
    import('@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz?url').then((m) => m.default),
};

/** The URLs of all OCR files (for the service worker's background fetch) */
export const ocrUrls = () => Promise.all(Object.values(OCR_FILES).map((f) => f()));

/** The longest side a picture is read at: more costs time and memory, not much text */
export const OCR_MAX_SIDE = 2600;
/** A worker idle this long is ended, giving back its ~100-200 MB */
const IDLE_MS = 30_000;
/** One picture taking longer than this is given up (the worker is ended) */
const TIMEOUT_MS = 120_000;

let worker: Promise<Tesseract> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

function start(): Promise<Tesseract> {
  return (worker ??= (async () => {
    const [{ createWorker, OEM }, workerPath, corePath, eng, deu] = await Promise.all([
      import('tesseract.js'),
      OCR_FILES.worker(),
      OCR_FILES.core(),
      OCR_FILES.eng().then(fetchBytes),
      OCR_FILES.deu().then(fetchBytes),
    ]);
    return createWorker(
      // The models as data (patches/tesseract.js: its init took a model's data for its code)
      [
        { code: 'eng', data: eng },
        { code: 'deu', data: deu },
      ],
      OEM.LSTM_ONLY,
      {
        workerPath,
        corePath,
        // A worker of the app's own (no blob: worker), and no cache of its own: the files are
        // the app's.
        workerBlobURL: false,
        cacheMethod: 'none',
      },
    );
  })().catch((err: unknown) => {
    worker = null;
    throw new OcrUnavailable(err);
  }));
}

/**
 * OCR's own files couldn't be loaded or its worker didn't start (offline, a file missing from
 * the build: F0gbKIcd's 404 in the Android app). Not the picture's fault: it's read again later.
 */
export class OcrUnavailable extends Error {
  constructor(cause: unknown) {
    super(`OCR unavailable: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = 'OcrUnavailable';
  }
}

/** Starts the worker with its models (throws OcrUnavailable), before a file is marked as read */
export async function ready(): Promise<void> {
  clearTimeout(idleTimer);
  await start();
  idleTimer = setTimeout(() => void stop(), IDLE_MS);
}

async function stop() {
  const w = worker;
  worker = null;
  clearTimeout(idleTimer);
  await (await w?.catch(() => null))?.terminate();
}

/** A picture (or a drawn page) as a PNG at most OCR_MAX_SIDE on its longer side, upright. */
export async function ocrImage(source: Blob | ImageBitmap): Promise<Blob> {
  const bitmap = source instanceof Blob ? await createImageBitmap(source) : source;
  try {
    const scale = Math.min(1, OCR_MAX_SIDE / Math.max(bitmap.width, bitmap.height, 1));
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale)),
    );
    const ctx = canvas.getContext('2d')!;
    // Transparent parts (a PNG's) read as white paper, not black.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    if (source instanceof Blob) bitmap.close();
  }
}

/**
 * The text in a picture (a photo, a screenshot, a scanned page). One at a time: a second call
 * waits for the first. Throws when the OCR can't run here (no WebAssembly SIMD, files missing).
 */
let queue: Promise<unknown> = Promise.resolve();
export function recognize(image: Blob | ImageBitmap): Promise<string> {
  const run = queue.then(async () => {
    clearTimeout(idleTimer);
    const png = await ocrImage(image);
    const w = await start();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        w.recognize(png),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('OCR timed out')), TIMEOUT_MS);
        }),
      ]);
      return result.data.text;
    } catch (err) {
      await stop();
      throw err;
    } finally {
      clearTimeout(timer);
      idleTimer = setTimeout(() => void stop(), IDLE_MS);
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

/** Cache Storage of the OCR files on the web (kept by the service worker across versions) */
export const OCR_CACHE = 'ocr';

/**
 * On the web: puts the OCR files into the service worker's cache in the background, one after
 * the other, so reading pictures works offline. Old versions' files are dropped. False when it
 * can't yet (no service worker registered so far, offline): the next sync tries again. The
 * app's builds have them bundled and don't call it.
 */
export async function fetchOcrFiles(): Promise<boolean> {
  if (typeof caches === 'undefined' || !navigator.onLine) return false;
  if (!(await navigator.serviceWorker?.getRegistration())) return false;
  const urls = (await ocrUrls()).map((u) => new URL(u, location.href).href);
  const cache = await caches.open(OCR_CACHE);
  for (const req of await cache.keys()) if (!urls.includes(req.url)) await cache.delete(req);
  for (const url of urls) if (!(await cache.match(url))) await cache.add(url);
  return true;
}
