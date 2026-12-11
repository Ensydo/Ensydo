import type { PDFDocumentProxy } from 'pdfjs-dist';

// pdf.js asks for its standard fonts (PDFs that name Helvetica & co. without embedding them) and
// its image decoders (JPEG 2000, JBIG2: scanned documents) by file name. They're bundled like the
// app's other files, hashed names and all, so they're served with this version and work offline:
// the factory below maps a name to its URL. Fetched only when a PDF needs one.
const FILES: Record<string, Record<string, () => Promise<string>>> = {
  standardFontDataUrl: import.meta.glob<string>(
    '../../node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}',
    { query: '?url', import: 'default' },
  ),
  wasmUrl: import.meta.glob<string>(
    [
      '../../node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm',
      '../../node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}_nowasm_fallback.js',
    ],
    { query: '?url', import: 'default' },
  ),
};

/** Hands pdf.js's worker the files it asks for (`useWorkerFetch: false`). */
class BinaryData {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const files = FILES[kind] ?? {};
    const load = Object.entries(files).find(([path]) => path.endsWith(`/${filename}`))?.[1];
    if (!load) throw new Error(`No ${kind} file ${filename}`);
    const res = await fetch(await load());
    if (!res.ok) throw new Error(`${filename}: ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

/**
 * Opens a PDF with pdf.js (loaded on first use; its worker parses it off the main thread). The
 * Android app's WebView has no PDF viewer of its own, phone browsers often download instead, so
 * every platform draws the pages itself. No scripts in the PDF run (pdf.js 6 evaluates nothing, and
 * scripting is off: no sandbox loaded), and nothing is fetched from elsewhere.
 *
 * The legacy build (jlGrtiS2): pdf.js 6 uses built-ins only Chrome 140 and later have
 * (`Uint8Array.prototype.toHex`, `Map.prototype.getOrInsertComputed`, `Math.sumPrecise`, …), and
 * the Android app runs on WebView 111 and later. Its polyfills (core-js) step aside where the
 * browser has them; ~60 KB more per file before compression.
 */
export async function openPdf(data: Uint8Array): Promise<PDFDocumentProxy> {
  const [pdfjs, { default: worker }] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  return pdfjs.getDocument({
    data,
    enableXfa: false,
    useWorkerFetch: false,
    BinaryDataFactory: BinaryData,
    // Fonts the PDF names but doesn't embed: from the bundle above, not from the system.
    useSystemFonts: false,
  }).promise;
}

/** A page with less text than this is taken for a scan (or a picture): OCR's job, later. */
export const SCANNED_BELOW = 20;

/**
 * A page's text from its runs (`getTextContent`'s items: runs of text, `{ str, hasEOL }`, and
 * marked-content tags without text): a run that ends a line ends it, runs on a line are joined.
 */
export const pageText = (items: readonly object[]): string =>
  items
    .map((i) => {
      const run = i as { str?: unknown; hasEOL?: unknown };
      return (typeof run.str === 'string' ? run.str : '') + (run.hasEOL ? '\n' : '');
    })
    .join('');

/**
 * How to read scanned pages: OCR of a drawn page, at most `pages` of them. `before` is called
 * first, with the text of the other pages (the text layer is all read before any OCR).
 */
export type PdfOcr = {
  read: (page: ImageBitmap) => Promise<string>;
  pages: number;
  /** The longest side a page is drawn at for it (px) */
  maxSide: number;
  before?: (text: string) => Promise<void>;
};

/**
 * The text of a PDF's pages (their text layer), page after page, until `max` characters are
 * there; and the pages that had (next to) none, which are likely scanned. With `ocr`, those are
 * then drawn and read by it (the first `ocr.pages` of them), their text in its page's place.
 */
export async function pdfText(
  data: Uint8Array,
  max: number,
  ocr?: PdfOcr,
): Promise<{ text: string; scanned: number[]; pages: number; ocred: number }> {
  const doc = await openPdf(data);
  try {
    const texts = new Map<number, string>();
    const scanned: number[] = [];
    let length = 0;
    for (let n = 1; n <= doc.numPages && length < max; n++) {
      const page = await doc.getPage(n);
      const text = pageText((await page.getTextContent()).items).trim();
      page.cleanup();
      if (text.replace(/\s/g, '').length < SCANNED_BELOW) scanned.push(n);
      else {
        texts.set(n, text);
        length += text.length + 2;
      }
    }
    const joined = () =>
      [...texts.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, t]) => t)
        .join('\n\n');
    let ocred = 0;
    if (ocr && scanned.length) {
      await ocr.before?.(joined());
      for (const n of scanned.slice(0, ocr.pages)) {
        if (length >= max) break;
        ocred++;
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: Math.min(3, ocr.maxSide / Math.max(base.width, base.height, 1)),
        });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvas, viewport }).promise;
        const bitmap = await createImageBitmap(canvas);
        canvas.width = canvas.height = 0;
        page.cleanup();
        let text = '';
        try {
          text = (await ocr.read(bitmap)).trim();
        } finally {
          bitmap.close();
        }
        if (!text) continue;
        texts.set(n, text);
        length += text.length + 2;
      }
    }
    return { text: joined(), scanned, pages: doc.numPages, ocred };
  } finally {
    void doc.loadingTask.destroy();
  }
}
