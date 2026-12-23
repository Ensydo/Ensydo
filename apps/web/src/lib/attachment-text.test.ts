import { describe, expect, it } from 'vitest';
import { drawingText, fileText, textFileText, wantsText } from './attachment-text';
import type { Attachment } from './attachments';
import { pageText } from './pdf';

const file = (values: Partial<Attachment> = {}): Attachment => ({
  id: 'f1',
  name: 'scan.pdf',
  type: 'application/pdf',
  size: 1000,
  key: '',
  addedAt: '2026-11-08T10:00:00Z',
  ...values,
});

describe('attachment text', () => {
  it('is read for PDFs and text files not read yet, within a size limit', () => {
    expect(wantsText(file())).toBe(true);
    expect(wantsText(file({ name: 'notes.md', type: '' }))).toBe(true);
    expect(wantsText(file({ name: 'log.txt', type: 'text/plain' }))).toBe(true);
    // Read already (also when it had none), a draft's file, too big, pictures (OCR, later)
    expect(wantsText(file({ textV: 1, text: '' }))).toBe(false);
    expect(wantsText(file({ id: 'local-1' }))).toBe(false);
    expect(wantsText(file({ size: 41e6 }))).toBe(false);
    expect(wantsText(file({ name: 'a.png', type: 'image/png' }))).toBe(false);
    expect(wantsText(file({ name: 'a.zip', type: 'application/zip' }))).toBe(false);
  });

  it('is read by OCR for pictures and scanned PDFs, where OCR runs', () => {
    const png = file({ name: 'a.png', type: 'image/png' });
    expect(wantsText(png, true)).toBe(true);
    expect(wantsText(png, false)).toBe(false);
    expect(wantsText(file({ name: 'a.svg', type: 'image/svg+xml' }), true)).toBe(false);
    expect(wantsText({ ...png, textV: 2, text: '' }, true)).toBe(false);
    // A PDF of which only its own text was read is read again, with OCR: pages may be scanned
    // behind a typed cover (m6z6i52m).
    expect(wantsText(file({ textV: 1, text: '' }), true)).toBe(true);
    expect(wantsText(file({ textV: 1, text: '' }), false)).toBe(false);
    expect(wantsText(file({ textV: 1, text: 'Passport' }), true)).toBe(true);
    expect(wantsText(file({ textV: 2, text: '' }), true)).toBe(false);
    expect(wantsText(file({ textV: 2, text: 'Passport' }), true)).toBe(false);
  });

  it('takes a drawing’s words: text elements and labels, not deleted ones (XHNK3oSe)', async () => {
    const scene = JSON.stringify({
      type: 'excalidraw',
      elements: [
        { type: 'rectangle', id: 'r' },
        { type: 'text', id: 't1', text: 'Kitchen' },
        { type: 'text', id: 't2', text: 'old note', isDeleted: true },
        { type: 'text', id: 't3', text: 'leak\nhere', containerId: 'a' },
        { type: 'text', id: 't4', text: '  ' },
      ],
    });
    expect(drawingText(scene)).toBe('Kitchen\nleak\nhere');
    const drawing = file({ name: 'Plan.excalidraw', type: 'application/vnd.excalidraw+json' });
    expect(wantsText(drawing, false)).toBe(true);
    expect(wantsText({ ...drawing, textV: 1, text: '' }, true)).toBe(false);
    expect(await fileText(drawing, new Blob([scene]), async () => {}, false)).toEqual({
      text: 'Kitchen\nleak\nhere',
      textV: 1,
    });
    expect(() => drawingText('{"type":"excalidraw"}')).toThrow();
  });

  // V8's SyntaxError quotes the input, and the error is logged (error reports).
  it('says nothing of a drawing file’s content when it isn’t JSON', () => {
    for (const json of [
      'PIN 4321 Anna',
      'Salary: Anna 5200, Bob 4100, Carla 3900',
      '{"type":"excalidraw","elements":[{"type":"text","text":"hello"}, Anna owes Bob 500 euros]}',
    ])
      expect(() => drawingText(json)).toThrow(/^not a drawing$/);
  });

  it('takes a text file’s start, without a character cut in half, and none from a binary', async () => {
    expect(await textFileText(new Blob(['Zählerstand 48213']))).toBe('Zählerstand 48213');
    const long = new Blob(['ü'.repeat(40_000)]);
    const text = await textFileText(long);
    expect(text).toMatch(/^ü+$/);
    expect(text.length).toBe(24 * 1024);
    expect(await textFileText(new Blob([new Uint8Array([0x50, 0x4b, 0, 3, 4])]))).toBe('');
  });

  it('joins a PDF page’s runs, ending lines where pdf.js says', () => {
    expect(
      pageText([
        { str: 'Reisepass ', hasEOL: false },
        { str: 'Nummer', hasEOL: true },
        {},
        { str: 'QX7731', hasEOL: false },
      ]),
    ).toBe('Reisepass Nummer\nQX7731');
  });
});
