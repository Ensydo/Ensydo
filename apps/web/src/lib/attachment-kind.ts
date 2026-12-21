/* eslint-disable ensydo-style/tokens -- a colour palette (data) */
import { typeByName, type Attachment } from '@ensydo/kernel';
import { isDrawing } from './drawing/drawing';

/**
 * What an attachment is, for how it's shown (AttachmentList, task iLx3M3gR's "by kind" design):
 * pictures, drawings (XHNK3oSe) and videos in a grid, documents as page cards, audio as a player, the rest as rows
 * with a coloured type badge.
 */
export type Kind =
  | 'image'
  | 'drawing'
  | 'video'
  | 'pdf'
  | 'audio'
  | 'text'
  | 'doc'
  | 'sheet'
  | 'slides'
  | 'zip'
  | 'other';

/** Where a kind goes in the list */
export type Group = 'media' | 'page' | 'audio' | 'row';

const ext = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? '';

const DOC = /^(docx?|odt|rtf|pages)$/;
const SHEET = /^(xlsx?|ods|csv|tsv|numbers)$/;
const SLIDES = /^(pptx?|odp|key)$/;
const ZIP = /^(zip|7z|rar|tar|gz|tgz|bz2|xz)$/;
const TEXT = /^(txt|md|markdown|log|json|xml|ya?ml|ini|toml)$/;

export function kindOf(a: Pick<Attachment, 'type' | 'name'>): Kind {
  // (Stored without a type, by the CLI before vTZ504EZ or a browser: by its name's ending.)
  const t = a.type || typeByName(a.name);
  const e = ext(a.name);
  // Before text: Excalidraw's files are JSON.
  if (isDrawing(a)) return 'drawing';
  // The same test as attachments.ts's isImage: only what an <img> shows.
  if (/^image\/(png|jpeg|gif|webp|avif|svg\+xml|bmp)$/.test(t)) return 'image';
  if (t.startsWith('video/')) return 'video';
  if (t === 'application/pdf' || (!t && e === 'pdf')) return 'pdf';
  if (t.startsWith('audio/')) return 'audio';
  if (SHEET.test(e) || /spreadsheet|ms-excel/.test(t)) return 'sheet';
  if (SLIDES.test(e) || /presentation|ms-powerpoint/.test(t)) return 'slides';
  if (DOC.test(e) || /wordprocessing|msword|rtf/.test(t)) return 'doc';
  if (ZIP.test(e) || /zip|compressed|x-tar|x-7z|x-rar|gzip/.test(t)) return 'zip';
  if (TEXT.test(e) || t.startsWith('text/')) return 'text';
  return 'other';
}

export function groupOf(kind: Kind): Group {
  if (kind === 'image' || kind === 'drawing' || kind === 'video') return 'media';
  if (kind === 'audio') return 'audio';
  if (kind === 'pdf' || kind === 'text' || kind === 'doc' || kind === 'sheet' || kind === 'slides')
    return 'page';
  return 'row';
}

/** The badge's colour, by kind */
export const TINT: Record<Kind, string> = {
  image: 'bg-sky-500',
  drawing: 'bg-pink-500',
  video: 'bg-violet-500',
  pdf: 'bg-red-500',
  audio: 'bg-orange-500',
  text: 'bg-slate-500',
  doc: 'bg-blue-600',
  sheet: 'bg-emerald-600',
  slides: 'bg-orange-600',
  zip: 'bg-amber-500',
  other: 'bg-zinc-500',
};

/** The type on the badge: the file's extension ("PDF", "XLSX"), else from its type, else "FILE" */
export function typeLabel(a: Pick<Attachment, 'type' | 'name'>): string {
  const e = ext(a.name);
  if (e && e.length <= 4) return e.toUpperCase();
  const sub = /^[a-z]+\/([a-z0-9]{1,4})$/i.exec(a.type)?.[1];
  return sub ? sub.toUpperCase() : 'FILE';
}

/** A length in seconds as "1:12" (or "1:02:03") */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

/**
 * A waveform: `n` bars from 0 to 1 (the loudest bar 1), each the peak of its stretch of the
 * samples. Looks at no more than `budget` samples in all (strided), so an hour of audio costs
 * the same as a minute.
 */
export function peaks(samples: Float32Array, n: number, budget = 200_000): number[] {
  const out = Array.from({ length: n }, () => 0);
  if (!samples.length || n <= 0) return out;
  const per = samples.length / n;
  const step = Math.max(1, Math.floor(samples.length / budget));
  for (let i = 0; i < n; i++) {
    const end = Math.min(samples.length, Math.floor((i + 1) * per));
    let max = 0;
    for (let j = Math.floor(i * per); j < end; j += step) {
      const v = Math.abs(samples[j]!);
      if (v > max) max = v;
    }
    out[i] = max;
  }
  const top = Math.max(...out);
  return top > 0 ? out.map((v) => Math.round((v / top) * 100) / 100) : out;
}
