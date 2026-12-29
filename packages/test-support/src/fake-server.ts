import { isOldDerivedId, MAX_PUSH_BYTES, MAX_PUSH_RECORDS } from '@ensydo/kernel';
import type {
  ForgetRequest,
  ForgetResponse,
  PullResponse,
  PurgedRecord,
  PushRequest,
  PushResponse,
  ServerRecord,
  SpaceRole,
} from '@ensydo/kernel';
import type { Transport } from '@ensydo/kernel';

/** The user FakeServer serves unless told otherwise */
export const FAKE_USER_ID = '00000000-0000-4000-8000-000000000001';

/**
 * In-memory server with the same base_seq semantics as the real one, for one user (with any
 * number of devices). Test-only: the engine tests and the sync simulation run against it.
 */
export class FakeServer {
  /** Purged records keep a tombstone: ciphertext null. */
  records = new Map<string, Omit<ServerRecord, 'ciphertext'> & { ciphertext: Uint8Array | null }>();
  /** Spaces created by pushes (the personal space always exists). */
  spaces: Set<string>;
  deleted = new Set<string>();
  /** The user's role per space (owner if not set); a space the user was removed from is 'gone'. */
  roles = new Map<string, SpaceRole | 'gone'>();
  /** How many users are in a space (1 if not set) */
  members = new Map<string, number>();
  /** Records pushed create_only (key records): never overwritten */
  fixed = new Set<string>();
  seq = 0;
  /** The sync epoch it tells (none: a server from before epochs) */
  epoch: string | undefined;
  /** It keeps trash marks (PullResponse.trash); off: a server from before them */
  trashMarks = true;
  constructor(
    private pageSize = 500,
    readonly userId = FAKE_USER_ID,
  ) {
    this.spaces = new Set([userId]);
  }

  forgets: ForgetRequest[] = [];

  pushes: PushRequest[] = [];
  /** Lists whose owner's plan doesn't sync: their records are left out (PushResponse.paused) */
  paused = new Set<string>();
  /** It notes each session's last push into a space that names itself; off: a server from before that */
  notesPushes = true;
  /** Spaces whose owner is at the record quota: their records are left out (PushResponse.full) */
  full = new Set<string>();

  transport(hooks: { beforePush?: () => Promise<void> } = {}): Transport {
    // A transport is a session.
    const last = new Map<string, NonNullable<PullResponse['pushed']>[number]>();
    return {
      pull: async (cursors, _epoch, pushed): Promise<PullResponse> => {
        const spaces = [...this.spaces].filter((id) => this.roles.get(id) !== 'gone').sort();
        const next: Record<string, number> = {};
        const records: ServerRecord[] = [];
        const purged: PurgedRecord[] = [];
        let more = false;
        for (const space of spaces) {
          const since = cursors[space] ?? 0;
          const all = [...this.records.values()]
            .filter((r) => r.space_id === space && r.seq > since)
            .sort((a, b) => a.seq - b.seq);
          const page = all.slice(0, this.pageSize - records.length - purged.length);
          for (const r of page) {
            if (r.ciphertext === null) purged.push({ space_id: r.space_id, id: r.id, seq: r.seq });
            else records.push(r as ServerRecord);
          }
          next[space] = page.at(-1)?.seq ?? since;
          if (page.length < all.length) more = true;
        }
        const told = [...last.values()].filter((p) => pushed?.includes(p.push_id));
        return {
          spaces: spaces.map((id) => ({
            id,
            kind: 'list',
            role: (this.roles.get(id) ?? 'owner') as SpaceRole,
            members: this.members.get(id) ?? 1,
          })),
          records,
          purged,
          cursors: next,
          more,
          ...(this.epoch ? { epoch: this.epoch } : {}),
          ...(this.trashMarks ? { trash: true } : {}),
          ...(told.length ? { pushed: told } : {}),
        };
      },
      push: async (req: PushRequest): Promise<PushResponse> => {
        await hooks.beforePush?.();
        this.pushes.push(req);
        const { records, purges = [], delete_spaces = [] } = req;
        // Same limits as the real server's body limit.
        const bytes = records.reduce((n, r) => n + r.ciphertext.length, 0);
        if (bytes > MAX_PUSH_BYTES || records.length > MAX_PUSH_RECORDS) throw new Error('413');
        const res: PushResponse = {
          accepted: [],
          conflicts: [],
          purged: [],
          deleted_spaces: [],
          refused: [],
        };
        // The real server answers 400, and the engine sets such a purge aside for a while. Here the
        // sync fails, so that a test sees it was sent.
        if (purges.some((p) => p.base_seq === 0)) throw new Error('HTTP 400');
        const role = (space: string) => this.roles.get(space) ?? 'owner';
        const refuse = (space: string) => {
          if (!res.refused!.includes(space)) res.refused!.push(space);
        };
        // As the real server (sync.ts): a record in a list the user may not write fails the
        // whole push, before anything is done; so does one under a legacy derived ID in the
        // personal space.
        for (const r of records)
          if (!this.deleted.has(r.space_id) && ['viewer', 'gone'].includes(role(r.space_id)))
            throw new Error('HTTP 403');
        for (const r of records)
          if (r.space_id === this.userId && isOldDerivedId(r.id))
            throw new Error('HTTP 400 legacy_id');
        for (const id of delete_spaces) {
          if (this.spaces.has(id) && role(id) !== 'owner') {
            refuse(id);
            continue;
          }
          this.spaces.delete(id);
          this.deleted.add(id);
          for (const [k, r] of this.records) if (r.space_id === id) this.records.delete(k);
          res.deleted_spaces.push(id);
        }
        for (const p of purges) {
          const key = `${p.space_id}/${p.id}`;
          const cur = this.records.get(key);
          if (!cur) continue;
          if (role(p.space_id) === 'viewer' || role(p.space_id) === 'gone') {
            refuse(p.space_id);
            continue;
          }
          if (cur.ciphertext !== null && p.base_seq !== undefined && p.base_seq !== cur.seq) {
            res.conflicts.push(cur as ServerRecord);
            continue;
          }
          // A tombstone would keep the legacy ID: gone without one (as forget).
          if (p.space_id === this.userId && isOldDerivedId(p.id)) {
            this.records.delete(key);
            res.purged.push({ space_id: p.space_id, id: p.id, seq: cur.seq });
            continue;
          }
          if (cur.ciphertext !== null) {
            this.records.set(key, { ...cur, key_id: '', ciphertext: null, seq: ++this.seq });
          }
          res.purged.push({ space_id: p.space_id, id: p.id, seq: this.records.get(key)!.seq });
        }
        for (const r of records) {
          if (this.paused.has(r.space_id)) {
            res.paused ??= [];
            if (!res.paused.includes(r.space_id)) res.paused.push(r.space_id);
            continue;
          }
          if (this.full.has(r.space_id)) {
            res.full ??= [];
            if (!res.full.includes(r.space_id)) res.full.push(r.space_id);
            continue;
          }
          if (this.deleted.has(r.space_id)) {
            if (!res.deleted_spaces.includes(r.space_id)) res.deleted_spaces.push(r.space_id);
            continue;
          }
          this.spaces.add(r.space_id);
          const key = `${r.space_id}/${r.id}`;
          const cur = this.records.get(key);
          if (cur?.ciphertext === null) {
            res.purged.push({ space_id: cur.space_id, id: cur.id, seq: cur.seq });
            continue;
          }
          // As the server: create_only counts only in the personal space,
          // where key records live; elsewhere it's a plain write.
          const personal = r.space_id === this.userId;
          const fixed = personal && !!r.create_only;
          if (cur && (cur.seq !== r.base_seq || (personal && this.fixed.has(key)) || fixed)) {
            res.conflicts.push(cur as ServerRecord);
            continue;
          }
          const { base_seq: _, create_only: __, trashed, trashed_anew: ___, ...rest } = r;
          if (fixed) this.fixed.add(key);
          // As the server: a list's own record keeps its mark unless its owner sets it.
          const mark = !this.trashMarks
            ? false
            : trashed && r.id === r.space_id && role(r.space_id) !== 'owner'
              ? cur?.trashed
              : trashed;
          const rec = { ...rest, ...(mark ? { trashed: true } : {}), seq: ++this.seq };
          this.records.set(key, rec);
          res.accepted.push({ space_id: r.space_id, id: r.id, seq: rec.seq });
        }
        const { push_id } = req;
        for (const space of new Set(res.accepted.map((a) => a.space_id))) {
          if (!this.notesPushes || !push_id || last.get(space)?.push_id === push_id) continue;
          const accepted = res.accepted.filter((a) => a.space_id === space);
          last.set(space, { push_id, accepted });
        }
        return res;
      },
      forget: async (req: ForgetRequest): Promise<ForgetResponse> => {
        this.forgets.push(req);
        const res: ForgetResponse = { forgotten: [], conflicts: [] };
        const role = (space: string) => this.roles.get(space) ?? 'owner';
        for (const f of req.records) {
          if (!isOldDerivedId(f.id) || ['viewer', 'gone'].includes(role(f.space_id))) continue;
          const key = `${f.space_id}/${f.id}`;
          const cur = this.records.get(key);
          if (cur && cur.seq !== f.seq && cur.ciphertext !== null) {
            res.conflicts.push(cur as ServerRecord);
            continue;
          }
          this.records.delete(key);
          res.forgotten.push({ space_id: f.space_id, id: f.id });
        }
        if (req.tombstones)
          for (const [key, r] of this.records)
            if (
              r.space_id === this.userId &&
              r.ciphertext === null &&
              r.seq <= req.tombstones &&
              isOldDerivedId(r.id)
            )
              this.records.delete(key);
        return res;
      },
    };
  }
}
