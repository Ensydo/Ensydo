import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Attachment } from './attachments';

// F0gbKIcd: in the Android app OCR's language models answered 404, and every picture shown was
// marked as read (`textV` 2, no text) for good. OCR's own files failing is not the picture's
// fault: it must not be marked, so it's read again once they load.

const ocr = vi.hoisted(() => ({ recognize: vi.fn(), ready: vi.fn() }));
vi.mock('./ocr', async (actual) => ({ ...(await actual<typeof import('./ocr')>()), ...ocr }));

const { fileText } = await import('./attachment-text');
const { OcrUnavailable, ready } = await vi.importActual<typeof import('./ocr')>('./ocr');

const png: Attachment = {
  id: 'f1',
  name: 'receipt.png',
  type: 'image/png',
  size: 1000,
  key: '',
  addedAt: '2026-11-16T10:00:00Z',
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('OCR whose files are missing', () => {
  it('starts as OcrUnavailable when a model answers 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );
    await expect(ready()).rejects.toBeInstanceOf(OcrUnavailable);
  });

  it('leaves a picture unmarked, so it is read again later', async () => {
    const missing = new OcrUnavailable(new Error('eng.traineddata.gz: 404'));
    ocr.ready.mockRejectedValue(missing);
    ocr.recognize.mockRejectedValue(missing);
    const before = vi.fn(async () => {});
    await expect(fileText(png, new Blob(['x']), before, true)).rejects.toBe(missing);
    expect(before).not.toHaveBeenCalled();
  });

  it('marks a picture before OCR reads it, once the files loaded', async () => {
    ocr.ready.mockResolvedValue(undefined);
    ocr.recognize.mockResolvedValue('Total 12.40');
    const before = vi.fn(async () => {});
    expect(await fileText(png, new Blob(['x']), before, true)).toEqual({
      text: 'Total 12.40',
      textV: 2,
    });
    expect(before).toHaveBeenCalledWith('', 2);
  });
});
