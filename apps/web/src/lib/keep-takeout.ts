import {
  isKeepNote,
  KEEP_MAX_FILES,
  KEEP_MAX_NOTE_FILE,
  type KeepAttach,
  type KeepInput,
} from '@ensydo/kernel';
import { unzipEntry, zipEntries, type ZipEntry } from './zip-entries';

/**
 * Google Keep's notes from a Google Takeout (qBqE1nsP): the zip, or several when Google split it, or
 * the notes' JSON files taken out of it. The kernel reads the notes (`keepPreview`, `importKeep`);
 * this finds them in the files and opens their pictures. Google documents no format, so the content
 * says what is a note, not the folder's name (Takeout translates it).
 */
export interface KeepTakeout extends Pick<KeepInput, 'files' | 'entries'> {
  /** The names of the picked files that couldn't be read */
  unread: string[];
  /** A picture of it, up to `max` bytes; null when it can't be read */
  open: (file: KeepAttach, max: number) => Promise<File | null>;
  /** A file's size as the zip says */
  size: (entry: string) => number;
}

/**
 * The most that is unpacked in all to look for notes: a Takeout of everything has thousands of
 * other JSON files, and a small zip can claim any number.
 */
const MAX_UNPACKED = 512 * 1024 * 1024;

const isJson = (name: string) => /\.json$/i.test(name);

async function isZip(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return head[0] === 0x50 && head[1] === 0x4b;
}

export async function readKeep(picked: File[]): Promise<KeepTakeout> {
  const files: KeepInput['files'] = [];
  const places = new Map<string, { zip: File; entry: ZipEntry }>();
  const unread: string[] = [];
  const utf8 = new TextDecoder();
  let notes = 0;
  let unpacked = 0;
  /** Whether it was a note, and there was still room for it */
  const take = (name: string, text: string, size: number): boolean => {
    if (!isKeepNote(text) || notes + size > KEEP_MAX_FILES) return false;
    notes += size;
    files.push({ name, text });
    return true;
  };
  for (const file of picked) {
    try {
      if (!(await isZip(file))) {
        const fits = isJson(file.name) && file.size <= KEEP_MAX_NOTE_FILE;
        if (!fits || !take(file.name, await file.text(), file.size)) unread.push(file.name);
        continue;
      }
      for (const entry of await zipEntries(file)) {
        // What's read of the zip counts too: a small note can claim gigabytes of packed bytes.
        const cost = entry.size + entry.packed;
        if (
          isJson(entry.name) &&
          entry.size <= KEEP_MAX_NOTE_FILE &&
          unpacked + cost <= MAX_UNPACKED
        ) {
          unpacked += cost;
          const data = await unzipEntry(file, entry, KEEP_MAX_NOTE_FILE);
          const text = data ? utf8.decode(data) : '';
          // Another product's file is none of the import's; a note past the limit is named below.
          if (data && !isKeepNote(text)) continue;
          if (data && take(entry.name, text, entry.size)) continue;
        }
        if (!places.has(entry.name)) places.set(entry.name, { zip: file, entry });
      }
    } catch {
      unread.push(file.name);
    }
  }
  return {
    files,
    entries: [...places].map(([name, { entry }]) => ({ name, size: entry.size })),
    unread,
    open: async ({ entry, name, kind }, max) => {
      const place = places.get(entry);
      const data = place && (await unzipEntry(place.zip, place.entry, max));
      return data ? new File([data], name, { type: kind }) : null;
    },
    size: (entry) => places.get(entry)?.entry.size ?? 0,
  };
}

/** The files that fit into what's left of the server's room, in their order; all of them without a server, which has no quota (0). */
export function keepFitting(
  all: KeepAttach[],
  size: (entry: string) => number,
  { quotaBytes, usedBytes }: { quotaBytes: number; usedBytes: number },
): KeepAttach[] {
  let room = quotaBytes ? quotaBytes - usedBytes : Infinity;
  return all.filter((a) => {
    const n = size(a.entry);
    if (n > room) return false;
    room -= n;
    return true;
  });
}
