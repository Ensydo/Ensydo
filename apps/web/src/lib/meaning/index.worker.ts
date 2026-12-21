// Search by meaning's index in a worker of its own (index-store.ts): opening and sealing blocks
// and scanning every vector stay off the main thread.
import { localCrypto, type LocalCrypto, type LocalKey } from '@ensydo/kernel';
import { MeaningIndex, type MeaningHit, type MeaningRow } from './index-store';

export type IndexRequest =
  | { id: number; t: 'open'; key: LocalKey; model: string; dims: number; rows: MeaningRow[] }
  | { id: number; t: 'diff'; items: [string, string][]; prune: boolean }
  | { id: number; t: 'put'; items: { id: string; key: string; vecs: Float32Array[] }[] }
  | { id: number; t: 'flush' }
  | {
      id: number;
      t: 'search';
      query: Float32Array;
      lift: number;
      spread: number;
      floor: number;
      drop: number;
      k: number;
    }
  | { id: number; t: 'close' };

export type IndexResponse =
  | {
      id: number;
      ok: true;
      need?: string[];
      put?: MeaningRow[];
      drop?: string[];
      hits?: MeaningHit[];
      count?: number;
    }
  | { id: number; ok: false; message: string };

let c: LocalCrypto | null = null;
let index: MeaningIndex | null = null;

const reply = (r: IndexResponse, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(r, transfer);

function opened(): MeaningIndex {
  if (!index) throw new Error('The index is not open');
  return index;
}

self.onmessage = async (e: MessageEvent<IndexRequest>) => {
  const r = e.data;
  try {
    c ??= await localCrypto();
    switch (r.t) {
      case 'open': {
        index = new MeaningIndex(c, r.key, r.model, r.dims);
        const drop = index.open(r.rows);
        return reply({ id: r.id, ok: true, drop, count: index.count });
      }
      case 'diff':
        return reply({ id: r.id, ok: true, need: opened().diff(r.items, r.prune) });
      case 'put':
        opened().put(r.items);
        return reply({ id: r.id, ok: true, count: opened().count });
      case 'flush': {
        const f = opened().flush();
        return reply(
          { id: r.id, ok: true, ...f },
          f.put.map((x) => x.s.buffer),
        );
      }
      case 'search':
        return reply({ id: r.id, ok: true, hits: opened().search(r.query, r) });
      case 'close':
        index = null;
        return reply({ id: r.id, ok: true });
    }
  } catch (err) {
    reply({ id: r.id, ok: false, message: err instanceof Error ? err.message : String(err) });
  }
};
