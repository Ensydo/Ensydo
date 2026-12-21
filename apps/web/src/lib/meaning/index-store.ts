/**
 * Search by meaning's index (n232y15P): the vectors of this device's tasks, in blocks
 * (vectors.ts), all in memory while the account is open, so a search never touches IndexedDB.
 * Blocks are stored sealed with the device's storage key (core's `sealBytes`, table `meaning`,
 * the block's ID). It runs in the index worker (index.worker.ts); the page reads and writes the
 * rows.
 */
import type { LocalCrypto, LocalKey } from '@ensydo/kernel';
import { Block, BLOCK_ROWS, decodeBlock, encodeBlock, related, type RelatedRules } from './vectors';

/** A related task: its score, which of its rows matched, and the key of the texts it was read from */
export interface MeaningHit {
  id: string;
  score: number;
  row: number;
  key: string;
}

/** A stored block: its ID and its bytes, sealed */
export interface MeaningRow {
  id: string;
  s: Uint8Array;
}

const TABLE = 'meaning';

export class MeaningIndex {
  private blocks = new Map<string, Block>();
  /** Which block holds a task, and what its rows were made from */
  private where = new Map<string, { block: Block; key: string }>();
  private dirty = new Set<string>();
  private next = 0;

  constructor(
    private readonly c: LocalCrypto,
    private readonly key: LocalKey,
    private readonly model: string,
    private readonly dims: number,
  ) {}

  get count() {
    return this.where.size;
  }

  /** Reads the stored blocks; returns the IDs of those to delete (another model's, unreadable) */
  open(rows: MeaningRow[]): string[] {
    const drop: string[] = [];
    for (const row of rows) {
      let b: Block | null;
      try {
        b = decodeBlock(row.id, this.c.openBytes(this.key, TABLE, row.id, row.s), this.model);
      } catch {
        b = null;
      }
      // Another model's, another key's, or damaged: made again from the tasks.
      if (!b || b.dims !== this.dims) {
        drop.push(row.id);
        continue;
      }
      this.blocks.set(b.id, b);
      for (const it of b.items) this.where.set(it.id, { block: b, key: it.key });
      this.next = Math.max(this.next, Number(b.id.slice(1)) + 1 || 0);
    }
    return drop;
  }

  private remove(id: string) {
    const w = this.where.get(id);
    if (!w) return;
    w.block.remove(id);
    this.dirty.add(w.block.id);
    this.where.delete(id);
  }

  /**
   * The tasks whose texts changed or are new. `prune`: `items` are all the tasks there are, and
   * those not among them are taken out (not while some aren't read yet: they stay).
   */
  diff(items: [string, string][], prune: boolean): string[] {
    const now = new Map(items);
    if (prune) for (const id of [...this.where.keys()]) if (!now.has(id)) this.remove(id);
    return items.filter(([id, k]) => this.where.get(id)?.key !== k).map(([id]) => id);
  }

  private roomFor(rows: number): Block {
    for (const b of this.blocks.values()) if (b.room >= rows) return b;
    const b = new Block(`b${this.next++}`, this.dims, Math.max(BLOCK_ROWS, rows));
    this.blocks.set(b.id, b);
    return b;
  }

  /** A task's vectors (normalized), in place of what it had */
  put(items: { id: string; key: string; vecs: Float32Array[] }[]) {
    for (const it of items) {
      this.remove(it.id);
      const b = this.roomFor(it.vecs.length);
      b.add(it.id, it.key, it.vecs);
      this.where.set(it.id, { block: b, key: it.key });
      this.dirty.add(b.id);
    }
  }

  /** The blocks changed since the last flush, sealed, and the IDs of those now empty */
  flush(): { put: MeaningRow[]; drop: string[] } {
    const put: MeaningRow[] = [];
    const drop: string[] = [];
    for (const id of this.dirty) {
      const b = this.blocks.get(id);
      if (!b) continue;
      if (!b.n) {
        this.blocks.delete(id);
        drop.push(id);
        continue;
      }
      put.push({ id, s: this.c.sealBytes(this.key, TABLE, id, encodeBlock(b, this.model)) });
    }
    this.dirty.clear();
    return { put, drop };
  }

  /**
   * `drop`: how much less a task's rows after its title count (Block.scan). Each hit has the key
   * of the texts its row is one of (chunks.ts textsOf), to tell whether the task changed since.
   */
  search(query: Float32Array, opts: RelatedRules & { drop?: number }): MeaningHit[] {
    const best = new Map<string, number>();
    const rows = new Map<string, number>();
    for (const b of this.blocks.values()) b.scan(query, best, rows, opts.drop ?? 0);
    return related(best, opts, rows).map((h) => ({ ...h, key: this.where.get(h.id)?.key ?? '' }));
  }
}
