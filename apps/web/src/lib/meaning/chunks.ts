/**
 * What search by meaning reads of a task (RDDu4kBq, "Decided"): its title,
 * its description in pieces of ~160 words (5 at most), its checklist lines and the text read from
 * its attachments (attachment-text.ts; on the task and its comments). Each piece gets its own
 * vector; a task's match is its best piece's. Comments aren't read (only what they attach).
 */
import type { Task } from '@ensydo/kernel';
import { plainMarkdown } from '../search-hits';

/** Words per piece: ~200 tokens, within the model's 256 */
export const PIECE_WORDS = 160;
const MAX_BODY = 5;
const MAX_CHECKLIST = 2;
const MAX_FILES = 2;

/** `text` in pieces of `PIECE_WORDS` words, `most` of them at most */
export function pieces(text: string, most: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let at = 0; at < words.length && out.length < most; at += PIECE_WORDS)
    out.push(words.slice(at, at + PIECE_WORDS).join(' '));
  return out;
}

/** Where a piece of a task's text comes from */
export type PieceKind = 'title' | 'body' | 'checklist' | 'file';

/**
 * The pieces of a task that get a vector, in their rows' order, the title first: what a related
 * task matched by (Block.scan's row, ult3oach). `name`: the file's, when the pieces are one file's.
 */
export function taskPieces(task: Task): { kind: PieceKind; text: string; name?: string }[] {
  // Without its list's name, which the plan had: a name every task of a list shares made them all
  // look alike to the model (a query's best match stood out less, n232y15P).
  const head = task.title.trim();
  const lines = task.checklist
    .map((i) => i.text.trim())
    .filter(Boolean)
    .join('; ');
  const read = [task, ...task.comments]
    .flatMap((x) => x.attachments)
    .filter((a) => (a.text ?? '').trim());
  const files = read.map((a) => a.text!.trim()).join(' ');
  const name = read.length === 1 ? read[0]!.name : undefined;
  return [
    ...(head ? [{ kind: 'title' as const, text: head }] : []),
    ...pieces(plainMarkdown(task.body), MAX_BODY).map((text) => ({ kind: 'body' as const, text })),
    ...pieces(lines, MAX_CHECKLIST).map((text) => ({ kind: 'checklist' as const, text })),
    ...pieces(files, MAX_FILES).map((text) => ({ kind: 'file' as const, text, name })),
  ];
}

/** The texts of a task that get a vector, the title first */
export function taskTexts(task: Task): string[] {
  return taskPieces(task).map((p) => p.text);
}

/** A short hash of the texts (FNV-1a, 52 bits as base 36): changes when any of them does */
export function textsKey(texts: string[]): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const t of texts) {
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = Math.imul(h2 ^ c, 2246822519);
    }
    h1 = Math.imul(h1 ^ 0x1f, 16777619);
    h2 = Math.imul(h2 ^ 0x1f, 2246822519);
  }
  return ((h1 >>> 0) * 0x100000 + ((h2 >>> 0) & 0xfffff)).toString(36);
}

/** Texts and their key, kept per task object (a changed task is a new object) */
const known = new WeakMap<Task, { texts: string[]; key: string }>();

export function textsOf(task: Task): { texts: string[]; key: string } {
  let v = known.get(task);
  if (!v) {
    const texts = taskTexts(task);
    known.set(task, (v = { texts, key: textsKey(texts) }));
  }
  return v;
}
