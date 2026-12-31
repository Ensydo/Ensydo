/**
 * Reads someone's zip of any size by its list of contents (the central directory, at its end):
 * only that list and the entries asked for are read from the disk, so a Takeout of many gigabytes
 * costs no more than the notes in it. The file is untrusted: every number in it is checked against
 * the file's own size, an entry is unpacked up to a limit whatever size it claims, and a name is
 * only a name (nothing here is ever written under it).
 */

/** One file of the zip */
export interface ZipEntry {
  name: string;
  /** Its size as the zip says */
  size: number;
  /** Where its bytes are, how many, and how they're packed */
  at: number;
  packed: number;
  method: number;
  encrypted: boolean;
}

export class NotZipError extends Error {
  override name = 'NotZipError';
  constructor() {
    super('Not a zip file');
  }
}

const END = 0x06054b50;
const END_64_AT = 0x07064b50;
const END_64 = 0x06064b50;
const ENTRY = 0x02014b50;
/** What may follow the last file of the list */
const SIGNATURE = 0x05054b50;
const LOCAL = 0x04034b50;
const UNKNOWN = 0xffffffff;
/** The longest list of contents that is read: about half a million files */
const MAX_LIST = 64 * 1024 * 1024;

async function view(file: Blob, from: number, to: number): Promise<DataView> {
  if (!(from >= 0 && from <= to && to <= file.size)) throw new NotZipError();
  return new DataView(await file.slice(from, to).arrayBuffer());
}

/** An 8-byte number; past what JS counts exactly it's no place in a file. */
function u64(v: DataView, at: number): number {
  const n = v.getBigUint64(at, true);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new NotZipError();
  return Number(n);
}

/** Where the list of contents is */
async function listAt(file: Blob): Promise<{ from: number; length: number }> {
  // The end record, from the back: a comment of up to 65535 bytes may follow it.
  const start = Math.max(0, file.size - 22 - 0xffff);
  const tail = await view(file, start, file.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== END) end--;
  if (end < 0) throw new NotZipError();
  const length = tail.getUint32(end + 12, true);
  const from = tail.getUint32(end + 16, true);
  // Over 4 GB or 65535 files: the numbers are in a record of their own.
  const at = start + end - 20;
  if (at >= 0) {
    const locator = await view(file, at, at + 20);
    if (locator.getUint32(0, true) === END_64_AT) {
      const place = u64(locator, 8);
      const big = await view(file, place, place + 56);
      if (big.getUint32(0, true) !== END_64) throw new NotZipError();
      return { length: u64(big, 40), from: u64(big, 48) };
    }
  }
  return { length, from };
}

/** The zip's files, in its order (folders left out). Throws NotZipError for anything else. */
export async function zipEntries(file: Blob): Promise<ZipEntry[]> {
  const { from, length } = await listAt(file);
  if (length > MAX_LIST) throw new NotZipError();
  const list = await view(file, from, from + length);
  const utf8 = new TextDecoder();
  const out: ZipEntry[] = [];
  let at = 0;
  let packed = 0;
  while (at + 46 <= length && list.getUint32(at, true) === ENTRY) {
    const names = at + 46;
    const extra = names + list.getUint16(at + 28, true);
    const next = extra + list.getUint16(at + 30, true) + list.getUint16(at + 32, true);
    if (next > length) throw new NotZipError();
    const entry: ZipEntry = {
      name: utf8.decode(new Uint8Array(list.buffer, names, extra - names)),
      size: list.getUint32(at + 24, true),
      at: list.getUint32(at + 42, true),
      packed: list.getUint32(at + 20, true),
      method: list.getUint16(at + 10, true),
      encrypted: (list.getUint16(at + 8, true) & 1) === 1,
    };
    bigNumbers(list, extra, extra + list.getUint16(at + 30, true), entry);
    // More than the whole file: some share their bytes, and a small zip could fill a device.
    packed += entry.packed;
    if (packed > file.size) throw new NotZipError();
    if (!entry.name.endsWith('/')) out.push(entry);
    at = next;
  }
  // Broken off in the middle: files would be missing without a word.
  const whole = at === length || (at + 4 <= length && list.getUint32(at, true) === SIGNATURE);
  if (!whole) throw new NotZipError();
  return out;
}

/** Takes the numbers over 4 GB from the entry's extra field, where they stand in a fixed order. */
function bigNumbers(list: DataView, from: number, to: number, entry: ZipEntry) {
  for (let at = from; at + 4 <= to; at += 4 + list.getUint16(at + 2, true)) {
    if (list.getUint16(at, true) !== 1) continue;
    const end = Math.min(to, at + 4 + list.getUint16(at + 2, true));
    let next = at + 4;
    for (const key of ['size', 'packed', 'at'] as const) {
      if (entry[key] !== UNKNOWN || next + 8 > end) continue;
      entry[key] = u64(list, next);
      next += 8;
    }
    return;
  }
}

/**
 * An entry's bytes; null when it can't be read (broken, encrypted, packed in another way) or holds
 * more than `max` bytes: then it isn't unpacked any further.
 */
export async function unzipEntry(
  file: Blob,
  entry: ZipEntry,
  max: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (entry.encrypted || entry.size > max) return null;
  try {
    const head = await view(file, entry.at, entry.at + 30);
    if (head.getUint32(0, true) !== LOCAL) return null;
    const from = entry.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const to = from + entry.packed;
    if (to > file.size) return null;
    const packed = file.slice(from, to);
    if (entry.method === 0)
      return entry.packed === entry.size ? new Uint8Array(await packed.arrayBuffer()) : null;
    if (entry.method !== 8) return null;
    return await upTo(packed.stream().pipeThrough(new DecompressionStream('deflate-raw')), entry);
  } catch {
    return null;
  }
}

/** Exactly the bytes the entry said it has; null for more (it stops there) or fewer. */
async function upTo(
  stream: ReadableStream<Uint8Array>,
  { size }: ZipEntry,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const parts: Uint8Array[] = [];
  let length = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > size) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  if (length !== size) return null;
  const out = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
