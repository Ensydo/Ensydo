/**
 * The meaning index's vectors (n232y15P): int8, one scale per vector, in blocks of up to
 * `BLOCK_ROWS` rows. A block is what's stored (sealed with the device's storage key, one row of
 * the `meaning` table each) and what a change rewrites; all blocks are in the index worker's
 * memory while the account is open, and a search scans them there.
 */

export const BLOCK_ROWS = 500;

/** A normalized vector as int8 (`q`) and the scale it was multiplied by */
export function quantize(v: Float32Array, out: Int8Array, at = 0): number {
  let max = 0;
  for (let i = 0; i < v.length; i++) max = Math.max(max, Math.abs(v[i]!));
  const scale = max > 0 ? 127 / max : 1;
  for (let i = 0; i < v.length; i++) out[at + i] = Math.round(v[i]! * scale);
  return scale;
}

/** `v` scaled to length 1 (in place) */
export function normalize(v: Float32Array): Float32Array {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i]! * v[i]!;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i]! /= n;
  return v;
}

/** One task's rows in a block */
interface BlockItem {
  id: string;
  /** chunks.ts `textsKey` of what its rows were made from */
  key: string;
  rows: number;
}

export class Block {
  items: BlockItem[] = [];
  vecs: Int8Array;
  scales: Float32Array;
  n = 0;
  constructor(
    readonly id: string,
    readonly dims: number,
    cap = BLOCK_ROWS,
  ) {
    this.vecs = new Int8Array(cap * dims);
    this.scales = new Float32Array(cap);
  }

  get room() {
    return this.scales.length - this.n;
  }

  private grow(rows: number) {
    if (this.n + rows <= this.scales.length) return;
    const cap = Math.max(this.n + rows, this.scales.length * 2);
    const vecs = new Int8Array(cap * this.dims);
    vecs.set(this.vecs.subarray(0, this.n * this.dims));
    const scales = new Float32Array(cap);
    scales.set(this.scales.subarray(0, this.n));
    this.vecs = vecs;
    this.scales = scales;
  }

  /** Adds a task's vectors (normalized) */
  add(id: string, key: string, vs: Float32Array[]) {
    this.grow(vs.length);
    for (const v of vs) {
      this.scales[this.n] = quantize(v, this.vecs, this.n * this.dims);
      this.n++;
    }
    this.items.push({ id, key, rows: vs.length });
  }

  /** Takes a task's rows out; false when it has none here */
  remove(id: string): boolean {
    let row = 0;
    const i = this.items.findIndex((it) => {
      if (it.id === id) return true;
      row += it.rows;
      return false;
    });
    if (i < 0) return false;
    const { rows } = this.items[i]!;
    const d = this.dims;
    this.vecs.copyWithin(row * d, (row + rows) * d, this.n * d);
    this.scales.copyWithin(row, row + rows, this.n);
    this.n -= rows;
    this.items.splice(i, 1);
    return true;
  }

  /**
   * The best score of each task against a normalized query: cosine similarity, from the int8
   * rows (`q · v / scale`). Writes into `best` by task ID, and which of its rows it was into
   * `rows` (0: the title, chunks.ts taskTexts). Rows after the first count `drop` less, so a title
   * that matches beats a line of a long description or a file that matches as well (ult3oach).
   */
  scan(query: Float32Array, best: Map<string, number>, rows?: Map<string, number>, drop = 0) {
    const d = this.dims;
    let row = 0;
    for (const it of this.items) {
      let top = -Infinity;
      let at = 0;
      for (let r = row; r < row + it.rows; r++) {
        let s = 0;
        const base = r * d;
        for (let j = 0; j < d; j++) s += query[j]! * this.vecs[base + j]!;
        s /= this.scales[r]!;
        if (r > row) s -= drop;
        if (s > top) {
          top = s;
          at = r - row;
        }
      }
      row += it.rows;
      const was = best.get(it.id);
      if (was === undefined || top > was) {
        best.set(it.id, top);
        rows?.set(it.id, at);
      }
    }
  }
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/** A block as bytes (before sealing): header length, header (JSON), scales, vectors */
export function encodeBlock(b: Block, model: string): Uint8Array {
  const header = enc.encode(
    JSON.stringify({ v: 1, model, dims: b.dims, items: b.items.map((i) => [i.id, i.key, i.rows]) }),
  );
  const pad = (4 - ((4 + header.length) % 4)) % 4;
  const at = 4 + header.length + pad;
  const out = new Uint8Array(at + b.n * 4 + b.n * b.dims);
  new DataView(out.buffer).setUint32(0, header.length, true);
  out.set(header, 4);
  out.set(new Uint8Array(b.scales.buffer, b.scales.byteOffset, b.n * 4), at);
  out.set(new Uint8Array(b.vecs.buffer, b.vecs.byteOffset, b.n * b.dims), at + b.n * 4);
  return out;
}

/** A block from its bytes; null when it's another model's or not one */
export function decodeBlock(id: string, bytes: Uint8Array, model: string): Block | null {
  try {
    const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
    const h = JSON.parse(dec.decode(bytes.subarray(4, 4 + len))) as {
      v: number;
      model: string;
      dims: number;
      items: [string, string, number][];
    };
    if (h.v !== 1 || h.model !== model) return null;
    const n = h.items.reduce((s, i) => s + i[2], 0);
    const b = new Block(id, h.dims, Math.max(n, BLOCK_ROWS));
    const at = 4 + len + ((4 - ((4 + len) % 4)) % 4);
    if (bytes.length !== at + n * 4 + n * h.dims) return null;
    b.scales.set(new Float32Array(bytes.slice(at, at + n * 4).buffer));
    b.vecs.set(new Int8Array(bytes.buffer, bytes.byteOffset + at + n * 4, n * h.dims));
    b.n = n;
    b.items = h.items.map(([iid, key, rows]) => ({ id: iid, key, rows }));
    return b;
  } catch {
    return null;
  }
}

/** How search by meaning picks the related tasks (`related`) */
export interface RelatedRules {
  /** At least this far above the median of all tasks' scores */
  lift: number;
  /** Within this of the best */
  spread: number;
  /** And at least this, whatever the others score (0: no floor) */
  floor: number;
  /** This many at most */
  k: number;
}

/**
 * The tasks related to a query, best first, `k` at most. This model's similarities are bunched
 * (any query scores ~0.6–0.75 against any task, 56yL9sRm), so what counts is standing out: at
 * least `lift` above the median of all tasks' scores, and within `spread` of the best; and, as a
 * query with nothing related still has a best, at least `floor` (ult3oach). `rows`: which of a
 * task's rows matched (Block.scan), passed on as `row`.
 */
export function related(
  best: Map<string, number>,
  { lift, spread, floor, k }: RelatedRules,
  rows?: Map<string, number>,
): { id: string; score: number; row: number }[] {
  const all = [...best].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
  if (!all.length) return [];
  const median = all[Math.floor(all.length / 2)]!.score;
  const top = all[0]!.score;
  return all
    .filter((x) => x.score >= median + lift && x.score >= top - spread && x.score >= floor)
    .slice(0, k)
    .map((x) => ({ ...x, row: rows?.get(x.id) ?? 0 }));
}
