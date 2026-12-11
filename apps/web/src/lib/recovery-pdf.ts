/**
 * The recovery key as a one-page PDF to print or keep (cUJpCkXq), written here on the device: no
 * library, no network, no font files. It uses the PDF's built-in fonts (Helvetica, Courier) in
 * WinAnsi encoding, which covers English and German; a character outside it becomes "?". The
 * content stream stays uncompressed, so the text can be found and copied in any reader.
 *
 * Loaded only when "Save as PDF" is tapped (RecoveryKeyForm imports it dynamically).
 */

export interface RecoveryPdf {
  title: string;
  /** Why the key matters (the "only way" line), wrapped to the page */
  intro: string;
  /** The key, groups of four joined by "-" */
  recoveryKey: string;
  /** Lines under the key: the account, the date */
  details: string[];
  /** The "keep it safe" line, last */
  keep: string;
}

const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 64;

/** Helvetica's advance widths (per 1000 em) for ASCII 32–126, from its standard AFM */
// prettier-ignore
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** WinAnsi codes of the characters beyond Latin-1 that German and English text uses */
const WIN_ANSI: Record<string, number> = {
  '€': 0x80,
  '‚': 0x82,
  '„': 0x84,
  '…': 0x85,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '–': 0x96,
  '—': 0x97,
};

/** A string as WinAnsi byte codes */
function codes(text: string): number[] {
  return [...text.normalize('NFC')].map((ch) => {
    const c = ch.codePointAt(0)!;
    if ((c >= 32 && c < 127) || (c >= 0xa0 && c <= 0xff)) return c;
    return WIN_ANSI[ch] ?? 63; // '?'
  });
}

/** One code's width in Helvetica: Latin-1 letters as their base letter (ä as a, ß 611) */
function width(code: number): number {
  if (code === 0xdf) return 611;
  // Unaccented, or the letter under the accent (NFD puts it first).
  const base = code < 127 ? code : String.fromCharCode(code).normalize('NFD').charCodeAt(0);
  return HELVETICA[base - 32] ?? 556;
}

const textWidth = (text: string, size: number) =>
  (codes(text).reduce((sum, c) => sum + width(c), 0) * size) / 1000;

/**
 * How much wider Helvetica-Bold runs than the regular widths above (at most ~10%): bold text is
 * measured with those and this slack instead of a second table.
 */
const BOLD = 1.1;

/** `size`, or smaller if `text` would be wider than `max` points on one line */
const fit = (text: string, size: number, max: number, factor = 1) =>
  Math.min(size, Math.floor(((size * max) / (textWidth(text, size) * factor)) * 10) / 10);

/** Words onto lines no wider than `max` points */
function wrap(text: string, size: number, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(next, size) > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** A PDF string literal, ASCII only: ( ) \ escaped, other bytes as octal */
function literal(text: string): string {
  let out = '(';
  for (const c of codes(text)) {
    if (c === 0x28 || c === 0x29 || c === 0x5c) out += `\\${String.fromCharCode(c)}`;
    else if (c < 127) out += String.fromCharCode(c);
    else out += `\\${c.toString(8).padStart(3, '0')}`;
  }
  return out + ')';
}

const n = (v: number) => (Math.round(v * 100) / 100).toString();

/** The page's drawing operators */
function content(doc: RecoveryPdf): string {
  const ops: string[] = [];
  const text = (font: string, size: number, x: number, y: number, s: string, grey = 0) =>
    ops.push(`BT ${n(grey)} g /${font} ${size} Tf ${n(x)} ${n(y)} Td ${literal(s)} Tj ET`);
  const inner = A4.w - 2 * MARGIN;
  let y = A4.h - MARGIN - 22;

  text('F2', fit(doc.title, 22, inner, BOLD), MARGIN, y, doc.title);
  y -= 34;
  for (const line of wrap(doc.intro, 11.5, inner)) {
    text('F1', 11.5, MARGIN, y, line, 0.2);
    y -= 17;
  }

  // The key in a box, four groups to a row as on screen.
  const groups = doc.recoveryKey.split('-');
  const rows: string[] = [];
  for (let i = 0; i < groups.length; i += 4) rows.push(groups.slice(i, i + 4).join('-'));
  const size = 22;
  const lead = 34;
  const pad = 24;
  const boxH = pad * 2 + size + lead * (rows.length - 1);
  y -= 12;
  ops.push(`0.95 g 0.75 G 1 w ${n(MARGIN)} ${n(y - boxH)} ${n(inner)} ${n(boxH)} re B`);
  let ky = y - pad - size * 0.8;
  for (const row of rows) {
    // Courier is 600/1000 em wide for every character.
    const w = (row.length * 600 * size) / 1000;
    text('F3', size, MARGIN + (inner - w) / 2, ky, row);
    ky -= lead;
  }
  y -= boxH + 32;

  // An address too long for the line gets smaller rather than leaving the page.
  for (const line of doc.details) {
    text('F1', fit(line, 11.5, inner), MARGIN, y, line);
    y -= 18;
  }
  y -= 10;
  for (const line of wrap(doc.keep, 11.5, inner / BOLD)) {
    text('F2', 11.5, MARGIN, y, line);
    y -= 17;
  }
  return ops.join('\n');
}

/** The finished PDF file */
export function recoveryPdf(doc: RecoveryPdf): Blob {
  const stream = content(doc);
  const font = (name: string) =>
    `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(A4.w)} ${n(A4.h)}] ` +
      '/Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    font('Helvetica'),
    font('Helvetica-Bold'),
    font('Courier-Bold'),
    `<< /Title ${literal(doc.title)} /Producer (Ensydo) >>`,
  ];
  // Every byte is ASCII (literal() escapes the rest), so string offsets are byte offsets.
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) pdf += `${at.toString().padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\n`;
  pdf += `startxref\n${xref}\n%%EOF\n`;
  return new Blob([pdf], { type: 'application/pdf' });
}
