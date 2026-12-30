/**
 * A sync server in memory, for the stage (`realistic`): what another device pushes reaches the
 * stage's app through its real sync, as from the real server (pull, the decryption worker, merge,
 * the database, the app reading it back). One user; the same base_seq rules as the server (as
 * core's engine tests' FakeServer).
 */
import type {
  PullResponse,
  PurgedRecord,
  PushRequest,
  PushResponse,
  ServerRecord,
  Transport,
} from '@ensydo/kernel';

const PAGE = 500;
/** A phone's round trip to the server (ms): what a pull brings lands that much later */
const LATENCY_MS = 150;

export class MemoryServer {
  #records = new Map<string, ServerRecord>();
  #spaces: Set<string>;
  #seq = 0;

  constructor(private readonly userId: string) {
    this.#spaces = new Set([userId]);
  }

  transport(): Transport {
    return {
      pull: async (cursors): Promise<PullResponse> => {
        await new Promise((r) => setTimeout(r, LATENCY_MS));
        const spaces = [...this.#spaces].sort();
        const next: Record<string, number> = {};
        const records: ServerRecord[] = [];
        const purged: PurgedRecord[] = [];
        let more = false;
        for (const space of spaces) {
          const since = cursors[space] ?? 0;
          const all = [...this.#records.values()]
            .filter((r) => r.space_id === space && r.seq > since)
            .sort((a, b) => a.seq - b.seq);
          const page = all.slice(0, Math.max(0, PAGE - records.length));
          records.push(...page);
          next[space] = page.at(-1)?.seq ?? since;
          if (page.length < all.length) more = true;
        }
        return {
          spaces: spaces.map((id) => ({
            id,
            kind: id === this.userId ? 'personal' : 'list',
            role: 'owner',
            members: 1,
          })),
          records,
          purged,
          cursors: next,
          more,
        };
      },
      push: async (req: PushRequest): Promise<PushResponse> => {
        await new Promise((r) => setTimeout(r, LATENCY_MS));
        const res: PushResponse = { accepted: [], conflicts: [], purged: [], deleted_spaces: [] };
        for (const r of req.records) {
          this.#spaces.add(r.space_id);
          const key = `${r.space_id}/${r.id}`;
          const cur = this.#records.get(key);
          if (cur && cur.seq !== r.base_seq) {
            res.conflicts.push(cur);
            continue;
          }
          const { base_seq: _, ...rest } = r;
          const rec: ServerRecord = { ...rest, seq: ++this.#seq };
          this.#records.set(key, rec);
          res.accepted.push({ space_id: r.space_id, id: r.id, seq: rec.seq });
        }
        return res;
      },
    };
  }
}
