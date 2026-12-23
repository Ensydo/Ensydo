import { ATTACHMENT_TEXT_FILE, setAttachmentText, type SyncEngine } from '@ensydo/kernel';
import { kindOf } from './attachment-kind';
import { attachmentBlob, isLocal, type Attachment } from './attachments';
import type { EnsydoDb } from './storage';

/**
 * Attachments' text, for search (lIxlBTvj): read once from the decrypted file on a device of a
 * member who may change the record (the one that attached it, or the first to show it), and
 * written into the file's entry in the item (core's setAttachmentText, capped there). It syncs,
 * merges and moves with the item, encrypted like the rest of it: the server sees none of it.
 * A PDF's text layer, a text file's start and a drawing's words (`textV` 1; XHNK3oSe); pictures
 * and scanned PDF pages by OCR
 * (#lib/ocr, `textV` 2), which is marked before it starts, so a crash (out of memory) doesn't
 * make it try again and again; but only once OCR's own files loaded, so a picture isn't marked
 * read when they couldn't (offline, missing: F0gbKIcd).
 *
 * One file at a time (text files and drawings in a lane of their own), when the page is idle and
 * shown; each file once per page load.
 */

/** The largest file of a kind whose text is read (bytes); a PDF's preview has the same limit */
const LIMIT: Partial<Record<ReturnType<typeof kindOf>, number>> = {
  pdf: 40e6,
  text: 2e6,
  image: 40e6,
  drawing: 25e6,
};
/** What was tried (core's `textV`): the file's own text, or OCR too */
export const OWN_TEXT = 1;
export const OCR_TEXT = 2;
/** Scanned pages of one PDF read by OCR, at most (each takes seconds on a phone) */
export const OCR_PAGES = 10;
/** Pictures OCR reads (what browsers decode; not SVG, a drawing) */
const OCR_TYPES = /^image\/(png|jpeg|webp|bmp|gif|avif)$/;

/**
 * Whether OCR can run here: WebAssembly with SIMD (Tesseract's core is built for it) and
 * OffscreenCanvas. Every current browser and WebView.
 */
export const canOcr = (() => {
  let known: boolean | undefined;
  return () =>
    (known ??=
      typeof OffscreenCanvas !== 'undefined' &&
      typeof createImageBitmap === 'function' &&
      typeof WebAssembly === 'object' &&
      // A function using a SIMD instruction (wasm-feature-detect's test)
      WebAssembly.validate(
        new Uint8Array([
          0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0,
          253, 15, 253, 98, 11,
        ]),
      ));
})();

/** Whether this file's text is still to be read (and can be, here) */
export function wantsText(a: Attachment, ocr = canOcr()): boolean {
  if (isLocal(a)) return false;
  const kind = kindOf(a);
  const limit = LIMIT[kind];
  if (limit === undefined || a.size > limit) return false;
  if (kind === 'image') return ocr && a.textV === undefined && OCR_TYPES.test(a.type);
  if (a.textV === undefined) return true;
  // A PDF of which only its own text was read (before OCR came or while it couldn't load, or by the
  // Android app, which has none): pages of it may be scanned.
  return ocr && kind === 'pdf' && a.textV < OCR_TEXT;
}

/** The text of a text file: its start, decoded; '' for one that turns out binary. */
export async function textFileText(blob: Blob): Promise<string> {
  // Characters can take up to 4 bytes; core cuts it to the cap.
  const text = await blob.slice(0, ATTACHMENT_TEXT_FILE * 2).text();
  if (text.includes('\0')) return '';
  // A character cut in half at the end of the slice
  return text.replace(/�+$/, '');
}

/**
 * The words in a drawing (an Excalidraw scene): its text elements' and labels', in the order
 * drawn, one per line; deleted ones left out. Read from the JSON, without Excalidraw.
 */
export function drawingText(json: string): string {
  let scene: { elements?: unknown } | null;
  try {
    scene = JSON.parse(json) as { elements?: unknown } | null;
  } catch {
    // Not the parser's error: it quotes the file, and what's thrown here is logged.
    throw new Error('not a drawing');
  }
  if (!scene || !Array.isArray(scene.elements)) throw new Error('not a drawing');
  return scene.elements
    .filter(
      (e): e is { text: string } =>
        !!e &&
        typeof e === 'object' &&
        (e as { type?: unknown }).type === 'text' &&
        !(e as { isDeleted?: unknown }).isDeleted &&
        typeof (e as { text?: unknown }).text === 'string',
    )
    .map((e) => e.text.trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * A file's text, read from its contents, and what was tried (`textV`); throws when it can't be
 * read (not what it says). `before`: called right before OCR starts, with the text found so far
 * and what is tried now.
 */
export async function fileText(
  a: Attachment,
  blob: Blob,
  before: (text: string, textV: number) => Promise<void>,
  ocr = canOcr(),
): Promise<{ text: string; textV: number }> {
  const kind = kindOf(a);
  if (kind === 'text') return { text: await textFileText(blob), textV: OWN_TEXT };
  if (kind === 'drawing') return { text: drawingText(await blob.text()), textV: OWN_TEXT };
  const { recognize, ready, OCR_MAX_SIDE } = ocr ? await import('./ocr') : {};
  if (kind === 'image') {
    if (!recognize || !ready) return { text: '', textV: OWN_TEXT };
    // OCR's files first: a picture isn't marked as read when they can't load (F0gbKIcd).
    await ready();
    await before('', OCR_TEXT);
    return { text: await recognize(blob), textV: OCR_TEXT };
  }
  const { pdfText } = await import('./pdf');
  const read = await pdfText(
    new Uint8Array(await blob.arrayBuffer()),
    ATTACHMENT_TEXT_FILE,
    recognize && OCR_MAX_SIDE
      ? {
          read: recognize,
          pages: OCR_PAGES,
          maxSide: OCR_MAX_SIDE,
          before: async (text) => {
            // The text layer searchable at once, also while OCR's files load (or can't).
            if (text) await before(text, OWN_TEXT);
            await ready?.();
            await before(text, OCR_TEXT);
          },
        }
      : undefined,
  );
  return { text: read.text, textV: recognize ? OCR_TEXT : OWN_TEXT };
}

/** The workspace's data, for reading (`reader`) and writing through its edit queue (`edit`) */
type Data = {
  reader: () => SyncEngine | null;
  engine: () => SyncEngine;
  edit: <T>(fn: () => Promise<T>, opts?: { long?: boolean }) => Promise<T | undefined>;
};

type Job = {
  data: Data;
  db: EnsydoDb | null;
  listId: string;
  /** The task or comment the file is on */
  recordId: string;
  a: Attachment;
};

/** Files asked for this page load (by ID): each is read once */
const asked = new Set<string>();

/** Files waiting to be read, one at a time per lane, and whether its reader runs */
type Lane = { jobs: Job[]; running: boolean };
/**
 * Two lanes: text files and drawings, read in a moment, never wait behind PDFs and pictures,
 * which may wait for OCR (seconds per page, more while its models load); a text file attached
 * with a scan is searchable at once (65nPBZVf).
 */
const quick: Lane = { jobs: [], running: false };
const slow: Lane = { jobs: [], running: false };
const QUICK = new Set<ReturnType<typeof kindOf>>(['text', 'drawing']);

/**
 * Reads the file's text soon, if it has none yet: for a file shown on a task (or one's own
 * comment) in a list the user may edit. Cheap to call again.
 */
export function readTextSoon(job: Job): void {
  if (!wantsText(job.a) || asked.has(job.a.id)) return;
  asked.add(job.a.id);
  const lane = QUICK.has(kindOf(job.a)) ? quick : slow;
  lane.jobs.push(job);
  if (!lane.running) void work(lane);
}

async function work(lane: Lane) {
  lane.running = true;
  try {
    for (let job = lane.jobs.shift(); job; job = lane.jobs.shift()) {
      await quiet();
      await read(job).catch((err: unknown) => console.warn('attachment text', err));
    }
  } finally {
    lane.running = false;
  }
}

/** Waits until the page is shown and the main thread has a moment */
async function quiet() {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible')
    await new Promise<void>((resolve) => {
      const on = () => {
        if (document.visibilityState !== 'visible') return;
        document.removeEventListener('visibilitychange', on);
        resolve();
      };
      document.addEventListener('visibilitychange', on);
    });
  await new Promise<void>((resolve) =>
    typeof requestIdleCallback === 'function'
      ? requestIdleCallback(() => resolve(), { timeout: 3000 })
      : setTimeout(resolve, 200),
  );
}

async function read({ data, db, listId, recordId, a }: Job) {
  const engine = data.reader();
  if (!engine) return void asked.delete(a.id);
  // A viewer's device leaves it to a member who may change the task.
  const role = (await engine.spaces()).find((s) => s.id === listId)?.role;
  if (role === 'viewer') return;
  let blob: Blob;
  try {
    blob = await attachmentBlob(engine, db, listId, a, false);
  } catch {
    // Offline and not on this device: next time it's shown.
    asked.delete(a.id);
    return;
  }
  /** Writes the text, unless the file was removed meanwhile or another device got further */
  const write = (text: string, textV: number) =>
    data.edit(async () => {
      const engine = data.engine();
      const p = (await engine.storage.get(recordId))?.payload;
      if (p?.type !== 'item' && p?.type !== 'comment') return;
      const entry = p.fields.attachments?.[a.id];
      if (!entry || entry.fields.deletedAt || (entry.fields.textV ?? 0) >= textV) return;
      await setAttachmentText(engine, recordId, a.id, text, textV);
    });
  let read = { text: '', textV: canOcr() ? OCR_TEXT : OWN_TEXT };
  try {
    // Marked before OCR starts, with the text found so far (a PDF's text layer): searchable at
    // once, and a crash isn't repeated.
    read = await fileText(a, blob, (text, textV) => write(text || (a.text ?? ''), textV));
  } catch (err) {
    // OCR's own files didn't load (offline, missing): nothing written, read on a later visit.
    if (err instanceof Error && err.name === 'OcrUnavailable') throw err;
    // Not what it says, one pdf.js can't read, or OCR failed: no text, and not tried again.
    console.warn('attachment text', err);
  }
  // The mark before OCR wrote this textV already: the text goes in on top of it.
  await data.edit(async () => {
    const engine = data.engine();
    const p = (await engine.storage.get(recordId))?.payload;
    if (p?.type !== 'item' && p?.type !== 'comment') return;
    const entry = p.fields.attachments?.[a.id];
    if (!entry || entry.fields.deletedAt || (entry.fields.textV ?? 0) > read.textV) return;
    // Text the mark kept and OCR didn't add to stays.
    if (entry.fields.textV === read.textV && !read.text) return;
    await setAttachmentText(engine, recordId, a.id, read.text, read.textV);
  });
}
