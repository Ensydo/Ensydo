import type { Table } from 'dexie';
import { writing } from './write-gate';
import { keyring, type Sealer } from './local-key';
import type { CachedCalendar, CachedPreview, StoredDraft, EnsydoDb } from './storage';

/**
 * The local database's tables besides records and meta, sealed with the device's storage key like
 * them (P2OTtf8o, docs/crypto-details.md "The device's storage"): attachment previews, drafts (a new task
 * given up, comments, drawings waiting to upload) and fetched calendars. A stored row is its key
 * and `s`, the value sealed (core's `sealJson`, AAD naming the table and the key); its Blobs (a
 * draft's files, a preview's picture) as bytes inside. Rows from before are read as they are
 * until `sealAll` (DexieStorage.sealAll) has sealed them.
 */

interface SealedRow {
  s: Uint8Array;
}

const BLOB = '$blob';
type BlobBytes = { [BLOB]: string; data: Uint8Array };

/** The value with every Blob read into bytes (async: before any transaction) */
async function withBytes(v: unknown): Promise<unknown> {
  if (v instanceof Blob) return { [BLOB]: v.type, data: new Uint8Array(await v.arrayBuffer()) };
  if (v instanceof Uint8Array || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return Promise.all(v.map(withBytes));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = await withBytes(x);
  return out;
}

/** The value with the Blobs back */
function withBlobs(v: unknown): unknown {
  if (v === null || typeof v !== 'object' || v instanceof Uint8Array) return v;
  if (Array.isArray(v)) return v.map(withBlobs);
  if (BLOB in v && (v as BlobBytes).data instanceof Uint8Array) {
    const b = v as BlobBytes;
    return new Blob([b.data as Uint8Array<ArrayBuffer>], { type: b[BLOB] });
  }
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withBlobs(x)]));
}

const isSealed = (row: unknown): row is SealedRow =>
  !!row && typeof row === 'object' && (row as SealedRow).s instanceof Uint8Array;

/** One sealed table: the same calls as Dexie's, values in the clear. */
export class SealedStore<T extends object> {
  constructor(
    private readonly db: EnsydoDb,
    readonly table: Table<T | SealedRow, string>,
    private readonly name: string,
    private readonly key: keyof T & string,
  ) {}

  private sealer(): Sealer | Promise<Sealer> {
    const ring = keyring(this.db);
    return ring.now() ?? ring.get();
  }

  private open(s: Sealer, row: T | SealedRow | undefined): T | undefined {
    if (!row || !isSealed(row)) return row;
    const id = (row as unknown as Record<string, string>)[this.key]!;
    return withBlobs(s.c.openJson(s.k, this.name, id, row.s)) as T;
  }

  /** The rows as stored, sealed: for writes inside a transaction of the caller's */
  async seal(values: T[]): Promise<(T | SealedRow)[]> {
    const plain = await Promise.all(values.map(withBytes));
    const s = await this.sealer();
    return values.map((v, i) => {
      const id = v[this.key] as unknown as string;
      return { [this.key]: id, s: s.c.sealJson(s.k, this.name, id, plain[i]) } as unknown as T;
    });
  }

  async get(id: string): Promise<T | undefined> {
    const s = await this.sealer();
    return this.open(s, await this.table.get(id));
  }
  async toArray(): Promise<T[]> {
    const s = await this.sealer();
    return (await this.table.toArray()).map((r) => this.open(s, r)!);
  }
  async put(value: T): Promise<void> {
    const [row] = await this.seal([value]);
    await writing(this.db, () => this.table.put(row!));
  }
  async bulkPut(values: T[]): Promise<void> {
    const rows = await this.seal(values);
    await writing(this.db, () => this.table.bulkPut(rows));
  }
  async delete(id: string): Promise<void> {
    await this.table.delete(id);
  }
  async bulkDelete(ids: string[]): Promise<void> {
    await this.table.bulkDelete(ids);
  }
  primaryKeys(): Promise<string[]> {
    return this.table.toCollection().primaryKeys();
  }

  /**
   * Seals the rows still in the clear. A row is replaced only if it's still the one read: one
   * written meanwhile (sealed already) stays as it is.
   */
  async sealAll(): Promise<number> {
    const plain = (await this.table.toArray()).filter((r): r is T => !isSealed(r));
    if (!plain.length) return 0;
    const sealed = await this.seal(plain);
    const ids = plain.map((r) => r[this.key] as unknown as string);
    return this.db.transaction('rw', this.table, async () => {
      const now = await this.table.bulkGet(ids);
      const same = sealed.filter(
        (_, i) => now[i] && !isSealed(now[i]) && sameRow(now[i], plain[i]),
      );
      await this.table.bulkPut(same);
      return same.length;
    });
  }
}

/** The same stored value (as IndexedDB gives back a copy, compared by content; Blobs by size) */
function sameRow(a: unknown, b: unknown): boolean {
  return JSON.stringify(a, blobAware) === JSON.stringify(b, blobAware);
}
const blobAware = (_k: string, v: unknown) =>
  v instanceof Blob ? `blob:${v.type}:${v.size}` : v instanceof Uint8Array ? [...v] : v;

export interface SealedStores {
  previews: SealedStore<CachedPreview>;
  drafts: SealedStore<StoredDraft>;
  calendars: SealedStore<CachedCalendar>;
}

const stores = new WeakMap<EnsydoDb, SealedStores>();

/** The sealed tables of a database connection */
export function sealed(db: EnsydoDb): SealedStores {
  let s = stores.get(db);
  if (!s) {
    s = {
      previews: new SealedStore(db, db.previews as never, 'previews', 'id'),
      drafts: new SealedStore(db, db.drafts as never, 'drafts', 'key'),
      calendars: new SealedStore(db, db.calendars as never, 'calendars', 'id'),
    };
    stores.set(db, s);
  }
  return s;
}
