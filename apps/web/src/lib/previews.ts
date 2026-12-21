import type { SyncEngine } from '@ensydo/kernel';
import { kindOf, peaks, type Kind } from './attachment-kind';
import { attachmentBlob, isLocal, type Attachment } from './attachments';
import type { CachedPreview, EnsydoDb } from './storage';
import type { ThumbRequest, ThumbResponse } from './thumb.worker';
import { sealed } from './sealed-store';

/**
 * Previews of attachments (AttachmentList): a photo's thumbnail, a drawing's picture, a video's first frame and
 * length, a PDF's first page and page count, an audio file's waveform and length, a text's first
 * lines. Made on this device from the decrypted file, so the server learns nothing new, and kept
 * in the device's database (`previews`) so each file is read for it once. Made only for files
 * that are about to be seen (the list asks when they near the screen), two at a time, the image
 * decoding in a worker; files over a size limit for their kind get none (the badge stays), so a
 * long video isn't downloaded and decrypted just for its first frame.
 */

export type Preview = Omit<CachedPreview, 'thumb'> & {
  /** An object URL for the thumbnail */
  src?: string;
  /** The picture itself, just attached from this device (uploads.svelte.ts): no thumbnail kept yet */
  local?: boolean;
};

/** A thumbnail's longer side, in pixels: a grid cell at 3× */
export const THUMB = 360;
/** Waveform bars */
export const BARS = 48;

/** The largest file of a kind that gets a preview (bytes) */
const LIMIT: Partial<Record<Kind, number>> = {
  image: 40e6,
  drawing: 25e6,
  video: 60e6,
  pdf: 40e6,
  audio: 25e6,
  text: 2e6,
};

/** Whether a preview is made for this file */
export function previewable(a: Attachment): boolean {
  const limit = LIMIT[kindOf(a)];
  return limit !== undefined && a.size <= limit;
}

/** Previews made or read this page load, by attachment ID */
const made = new Map<string, Promise<Preview | null>>();

/**
 * The attachment's preview: from memory, this device's database, or made now from the file
 * (then kept). Null when there is none (not previewable, an unknown format, offline and not
 * cached): the badge stays.
 */
export function previewOf(
  engine: SyncEngine,
  db: EnsydoDb | null,
  listId: string,
  a: Attachment,
): Promise<Preview | null> {
  if (!previewable(a)) return Promise.resolve(null);
  let p = made.get(a.id);
  if (!p) {
    p = (async () => {
      // A draft's file (#lib/attachments localAttachment) isn't kept: its ID is for now only.
      const keep = isLocal(a) ? null : db;
      const stored = keep
        ? await sealed(keep)
            .previews.get(a.id)
            .catch(() => undefined)
        : undefined;
      if (stored) return shown(stored);
      const fresh = await queued(() => make(engine, db, listId, a));
      // Offline or a failed download: try again next time.
      if (fresh === undefined) return null;
      if (keep)
        void sealed(keep)
          .previews.put(fresh)
          .catch(() => undefined);
      return shown(fresh);
    })();
    made.set(a.id, p);
    p.then(
      (r) => r === null && made.delete(a.id),
      () => made.delete(a.id),
    );
  }
  return p;
}

/** A preview already in memory, without waiting (to draw it at once when it is) */
export const knownPreviews = new Map<string, Preview>();

function shown(c: CachedPreview): Preview | null {
  if (c.none) return null;
  const { thumb, ...rest } = c;
  const p: Preview = { ...rest, ...(thumb ? { src: URL.createObjectURL(thumb) } : {}) };
  // A picture just attached here, shown full size until now (uploads.svelte.ts): its source let
  // go once the thumbnail has surely replaced it (an <img> keeps its picture until the new one).
  const local = knownPreviews.get(c.id);
  if (local?.local && local.src) {
    const src = local.src;
    setTimeout(() => URL.revokeObjectURL(src), 10_000);
  }
  knownPreviews.set(c.id, p);
  return p;
}

/** At most two previews made at a time: each holds a decrypted file. */
const RUNNING = 2;
let running = 0;
const waiting: (() => void)[] = [];
async function queued<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= RUNNING) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

/** A new preview, `{ none }` when the file has none, undefined when it couldn't be read now. */
async function make(
  engine: SyncEngine,
  db: EnsydoDb | null,
  listId: string,
  a: Attachment,
): Promise<CachedPreview | undefined> {
  let blob: Blob;
  try {
    // Not kept in memory for this: only when it's opened.
    blob = await attachmentBlob(engine, db, listId, a, false);
  } catch {
    return undefined;
  }
  try {
    const made = await MAKERS[kindOf(a)]?.(blob);
    if (made) return { id: a.id, ...made };
  } catch {
    // Not what it says it is, or the browser can't read it.
  }
  return { id: a.id, none: true };
}

type Made = Omit<CachedPreview, 'id'>;
const MAKERS: Partial<Record<Kind, (blob: Blob) => Promise<Made>>> = {
  image: imagePreview,
  drawing: drawingPreview,
  video: videoPreview,
  pdf: pdfPreview,
  audio: audioPreview,
  text: textPreview,
};

let worker: Worker | undefined;
let workerBroken = false;
let nextId = 0;
const answers = new Map<number, (r: ThumbResponse | null) => void>();

function thumbWorker(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined')
    return null;
  if (!worker) {
    worker = new Worker(new URL('./thumb.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<ThumbResponse>) => {
      answers.get(e.data.id)?.(e.data);
      answers.delete(e.data.id);
    };
    worker.onerror = (e) => {
      e.preventDefault?.();
      workerBroken = true;
      worker?.terminate();
      worker = undefined;
      for (const answer of answers.values()) answer(null);
      answers.clear();
    };
  }
  return worker;
}

async function imagePreview(blob: Blob): Promise<Made> {
  const w = thumbWorker();
  // SVGs can't be decoded in a worker.
  if (w && blob.type !== 'image/svg+xml') {
    const id = nextId++;
    const res = await new Promise<ThumbResponse | null>((resolve) => {
      answers.set(id, resolve);
      w.postMessage({ id, blob, max: THUMB } satisfies ThumbRequest);
    });
    if (res?.ok) return { thumb: res.thumb, width: res.width, height: res.height };
  }
  // On this thread: no worker, or it couldn't (an SVG, a format only <img> knows).
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const { naturalWidth: width, naturalHeight: height } = img;
    const thumb = await draw(img, width, height, blob.type === 'image/jpeg');
    return { thumb, width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A JPEG (or WebP, keeping transparency) at most THUMB px on its longer side */
function draw(source: CanvasImageSource, width: number, height: number, jpeg = true) {
  const scale = Math.min(1, THUMB / Math.max(width, height, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('no thumbnail'))),
      jpeg ? 'image/jpeg' : 'image/webp',
      0.8,
    ),
  );
}

/**
 * A drawing's picture: Excalidraw's own SVG export, light, on the drawing's background (dark mode
 * shows it through Excalidraw's dark filter, AttachmentList). Loads the editor's code.
 */
async function drawingPreview(blob: Blob): Promise<Made> {
  const { preview } = await import('./drawing/island');
  const { svg } = await preview(await blob.text());
  return { thumb: svg };
}

/** Waits for an element's event, failing on `error` or after `ms` */
function once(el: HTMLMediaElement, event: string, ms = 15_000) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => done(new Error('timed out')), ms);
    const ok = () => done();
    const bad = () => done(new Error('media error'));
    function done(err?: Error) {
      clearTimeout(timer);
      el.removeEventListener(event, ok);
      el.removeEventListener('error', bad);
      if (err) reject(err);
      else resolve();
    }
    el.addEventListener(event, ok);
    el.addEventListener('error', bad);
  });
}

/** A frame from a moment in (black first frames are common) and the length */
async function videoPreview(blob: Blob): Promise<Made> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    video.src = url;
    await once(video, 'loadeddata');
    const duration = Number.isFinite(video.duration) ? video.duration : undefined;
    video.currentTime = Math.min(1, (duration ?? 0) / 10);
    await once(video, 'seeked').catch(() => undefined);
    const thumb = video.videoWidth
      ? await draw(video, video.videoWidth, video.videoHeight)
      : undefined;
    return { ...(thumb ? { thumb } : {}), ...(duration ? { duration } : {}) };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** The first page, drawn by pdf.js (it parses in its own worker), and the page count */
async function pdfPreview(blob: Blob): Promise<Made> {
  const { openPdf } = await import('./pdf');
  const doc = await openPdf(new Uint8Array(await blob.arrayBuffer()));
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({
      scale: THUMB / Math.max(base.width, base.height, 1),
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const thumb = await draw(canvas, canvas.width, canvas.height);
    canvas.width = canvas.height = 0;
    return { thumb, pages: doc.numPages };
  } finally {
    void doc.loadingTask.destroy();
  }
}

/**
 * The waveform and length. Decoded at a low sample rate: a waveform needs no more, and ten
 * minutes take ~20 MB instead of ~200.
 */
async function audioPreview(blob: Blob): Promise<Made> {
  const ctx = new OfflineAudioContext(1, 1, 8000);
  const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
  return { duration: buffer.duration, peaks: peaks(buffer.getChannelData(0), BARS) };
}

/** The first lines (from the first few KB only) */
async function textPreview(blob: Blob): Promise<Made> {
  const text = await blob.slice(0, 4096).text();
  const lines = text
    .split(/\r?\n/)
    .slice(0, 14)
    .map((l) => l.slice(0, 80));
  return { lines };
}
