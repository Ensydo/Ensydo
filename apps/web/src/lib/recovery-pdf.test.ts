import { describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { recoveryPdf } from './recovery-pdf';

const KEY = 'K7M2-9XQF-ABCD-EFGH-JKMN-PQRS-TVWX-YZ01';

/** The PDF's text as a reader extracts it, one string per text run */
async function readText(blob: Blob): Promise<string[]> {
  const data = new Uint8Array(await blob.arrayBuffer());
  const pdf = await getDocument({
    data,
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
  expect(pdf.numPages).toBe(1);
  const page = await pdf.getPage(1);
  const { items } = await page.getTextContent();
  return items.map((i) => ('str' in i ? i.str : '')).filter(Boolean);
}

describe('recoveryPdf', () => {
  it('is a PDF a reader opens, with the key, account, date and the lines around them', async () => {
    const blob = recoveryPdf({
      title: 'Ensydo-Wiederherstellungsschlüssel',
      intro:
        'Wenn du dein Passwort vergisst, kommst du nur mit diesem Schlüssel wieder an deine Daten. Sonst kann das niemand, auch nicht der Admin des Servers.',
      recoveryKey: KEY,
      details: ['Konto: jo (o)\\@example.com', 'Erstellt: 2026-11-17'],
      keep: 'Bewahre ihn sicher auf, z. B. in einem Passwortmanager.',
    });
    expect(blob.type).toBe('application/pdf');
    const text = await readText(blob);
    const all = text.join(' ');
    // The key, four groups to a row.
    expect(text).toContain('K7M2-9XQF-ABCD-EFGH');
    expect(text).toContain('JKMN-PQRS-TVWX-YZ01');
    // Umlauts and the characters PDF strings escape come through as written.
    expect(text).toContain('Ensydo-Wiederherstellungsschlüssel');
    expect(text).toContain('Konto: jo (o)\\@example.com');
    expect(text).toContain('Erstellt: 2026-11-17');
    expect(all).toContain('Bewahre ihn sicher auf');
    // The long line wraps instead of running off the page, without losing a word.
    expect(text.filter((t) => t.startsWith('Wenn') || t.includes('Admin')).length).toBe(2);
    expect(all.replace(/\s+/g, ' ')).toContain('auch nicht der Admin des Servers.');
  });

  it('shrinks a line too long for the page instead of running off it', async () => {
    const long = `Account: ${'a'.repeat(120)}@example.com`;
    const blob = recoveryPdf({
      title: 't',
      intro: 'x',
      recoveryKey: KEY,
      details: [long],
      keep: 'y',
    });
    const data = new Uint8Array(await blob.arrayBuffer());
    const pdf = await getDocument({ data, verbosity: 0 }).promise;
    const page = await pdf.getPage(1);
    const { items } = await page.getTextContent();
    const item = items.find((i) => 'str' in i && i.str === long);
    const right = item && 'width' in item ? Number(item.transform[4]) + item.width : Infinity;
    // The page's width less its 64 pt margin
    expect(right).toBeLessThanOrEqual(Number(page.view[2]) - 64 + 0.5);
  });

  it('writes characters outside WinAnsi as "?" instead of breaking the file', async () => {
    const text = await readText(
      recoveryPdf({ title: 'Key 🔑', intro: 'x', recoveryKey: KEY, details: [], keep: 'y' }),
    );
    expect(text).toContain('Key ?');
  });
});
