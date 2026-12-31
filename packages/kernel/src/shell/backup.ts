import * as v from 'valibot';
import { UuidSchema, KeyIdSchema, MAX_CIPHERTEXT_BYTES } from '../data/protocol';
import { currentDate } from './host';
import { Zip, ZipPassThrough, Unzip } from 'fflate';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BackupFormatError,
  OLD_BACKUP_FORMAT,
  BackupTooNewError,
  BackupManifestSchema,
} from '../data/backup';
import { encode, decode } from '@msgpack/msgpack';

import type {
  BackupContents,
  BackupWritten,
  BackupManifest,
  BackupHead,
  BackupFile,
  BackupRecord,
} from '../types/backup';

const RecordTupleSchema = v.tuple([
  UuidSchema,
  UuidSchema,
  KeyIdSchema,
  v.pipe(
    v.custom<Uint8Array>((b) => b instanceof Uint8Array),
    v.check((b) => b.length > 0 && b.length <= MAX_CIPHERTEXT_BYTES),
  ),
]);

const MANIFEST = 'backup.json';
const RECORDS = 'records.msgpack';
const FILES = 'files/';

/**
 * The most an entry may hold, read as it comes: the manifest is a few KiB;
 * records go by the server's record quota (1 GiB of ciphertext, `records.recordBytes`) with room
 * for lists others own; an attachment by the largest one an instance may take, encrypted.
 */
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_RECORDS_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_FILE_ENTRY_BYTES = 1024 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Writes a backup as zip chunks to `sink`, awaited one after the other (a file on Android, Blob
 * parts on the web).
 */
export async function writeBackup(
  contents: BackupContents,
  sink: (chunk: Uint8Array) => Promise<void> | void,
  now = currentDate(),
): Promise<BackupWritten> {
  let out: Uint8Array[] = [];
  let failed: Error | null = null;
  let bytes = 0;
  const zip = new Zip((err, chunk) => {
    if (err) failed = err;
    else if (chunk.length) out.push(chunk);
  });
  const drain = async () => {
    if (failed) throw failed;
    const chunks = out;
    out = [];
    for (const c of chunks) {
      bytes += c.length;
      await sink(c);
    }
  };
  const add = async (name: string, data: Uint8Array) => {
    const entry = new ZipPassThrough(name);
    entry.mtime = now;
    zip.add(entry);
    entry.push(data, true);
    await drain();
  };
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    v: BACKUP_VERSION,
    createdAt: now.toISOString(),
    userId: contents.userId,
    recovery: contents.recovery,
    spaces: contents.spaces.map(({ id, kind, role }) => ({ id, kind, role })),
  };
  await add(MANIFEST, new TextEncoder().encode(JSON.stringify(manifest)));
  await add(
    RECORDS,
    encode(contents.records.map((r) => [r.space_id, r.id, r.key_id, r.ciphertext, !!r.sent])),
  );
  let files = 0;
  let missing = 0;
  for await (const f of contents.files) {
    if (!f.data) {
      missing++;
      continue;
    }
    await add(`${FILES}${f.space}/${f.id}/${f.item}`, f.data);
    files++;
  }
  zip.end();
  await drain();
  return { records: contents.records.length, files, missing, bytes };
}

/**
 * Reads a backup from its bytes, as a stream: `head` once the manifest and the records are in,
 * then `files` one after the other. Throws BackupFormatError for anything that isn't one, and
 * BackupTooNewError for a newer format.
 */
export async function readBackup(
  chunks: AsyncIterable<Uint8Array>,
  on: { head: (head: BackupHead) => Promise<void>; file?: (file: BackupFile) => Promise<void> },
): Promise<void> {
  const done: { name: string; data: Uint8Array }[] = [];
  let failed: Error | null = null;
  // The writer only stores (writeBackup): a compressed entry isn't one of ours, and inflating it
  // could make gigabytes of a small file. Each entry is capped as it's read.
  const unzip = new Unzip((entry) => {
    if (entry.compression !== 0) return void (failed = new BackupFormatError());
    const cap =
      entry.name === MANIFEST
        ? MAX_MANIFEST_BYTES
        : entry.name === RECORDS
          ? MAX_RECORDS_BYTES
          : parseFileName(entry.name)
            ? MAX_FILE_ENTRY_BYTES
            : 0;
    const parts: Uint8Array[] = [];
    let size = 0;
    entry.ondata = (err, chunk, final) => {
      if (err) return void (failed = err);
      if (failed) return;
      size += chunk.length;
      if (size > cap && cap) return void (failed = new BackupFormatError());
      // Anything else is skipped, not kept.
      if (cap) parts.push(chunk);
      if (final) done.push({ name: entry.name, data: concat(parts) });
    };
    entry.start();
  });
  let manifest: BackupManifest | null = null;
  let head = false;
  const take = async () => {
    if (failed) throw new BackupFormatError();
    for (const e of done.splice(0)) {
      if (!head) {
        if (!manifest) {
          if (e.name !== MANIFEST) throw new BackupFormatError();
          manifest = parseManifest(e.data);
          continue;
        }
        if (e.name !== RECORDS) throw new BackupFormatError();
        await on.head({ manifest, records: parseRecords(e.data) });
        head = true;
        continue;
      }
      const file = parseFileName(e.name);
      if (file && on.file) await on.file({ ...file, data: e.data });
    }
  };
  let any = false;
  for await (const chunk of chunks) {
    any ||= chunk.length > 0;
    try {
      unzip.push(chunk);
    } catch {
      throw new BackupFormatError();
    }
    await take();
  }
  try {
    unzip.push(new Uint8Array(0), true);
  } catch {
    throw new BackupFormatError();
  }
  await take();
  if (!any || !head) throw new BackupFormatError();
}

function parseManifest(data: Uint8Array): BackupManifest {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(data));
  } catch {
    throw new BackupFormatError();
  }
  const format = (json as { format?: unknown; v?: unknown } | null)?.format;
  if (format !== BACKUP_FORMAT && format !== OLD_BACKUP_FORMAT) throw new BackupFormatError();
  const version = (json as { v?: unknown }).v;
  if (typeof version === 'number' && version > BACKUP_VERSION) throw new BackupTooNewError();
  const parsed = v.safeParse(BackupManifestSchema, json);
  if (!parsed.success) throw new BackupFormatError();
  return parsed.output;
}

function parseRecords(data: Uint8Array): BackupRecord[] {
  let list: unknown;
  try {
    list = decode(data);
  } catch {
    throw new BackupFormatError();
  }
  if (!Array.isArray(list)) throw new BackupFormatError();
  return list.map((t) => {
    const parsed = v.safeParse(RecordTupleSchema, t);
    if (!parsed.success) throw new BackupFormatError();
    const [space_id, id, key_id, ciphertext] = parsed.output;
    // (A fifth item since `sent` was noted, which the schema leaves out.)
    return { space_id, id, key_id, ciphertext, sent: (t as unknown[])[4] === true };
  });
}

function parseFileName(name: string): { space: string; id: string; item: string } | null {
  if (!name.startsWith(FILES)) return null;
  const [space, id, item, ...rest] = name.slice(FILES.length).split('/');
  if (rest.length || !space || !id || !item) return null;
  if (![space, id, item].every((x) => UUID.test(x))) return null;
  return { space, id, item };
}

function concat(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
