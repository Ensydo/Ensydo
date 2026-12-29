import { joinList, receiveShares } from '@ensydo/kernel';
import type { AccountApi } from '@ensydo/kernel';
import { toBase64 } from '@ensydo/kernel';
import { newId } from '@ensydo/kernel';
import { deriveIdentity, deriveKemIdentity, generateKey, openFromUser } from '@ensydo/kernel';
import {
  confirmKeyVersions,
  ensureOwners,
  reencryptLists,
  rekeyLists,
  resendInvites,
  takeNewKeys,
} from '@ensydo/kernel';
import type { Sharer, SharingApi } from '@ensydo/kernel';
import type {
  IncomingShare,
  MembersResponse,
  PendingInvite,
  PullResponse,
  PurgedRecord,
  PushRequest,
  PushResponse,
  ServerRecord,
  SpaceKind,
  SpaceRole,
  UserInfo,
} from '@ensydo/kernel';
import { parseKeyId, SyncEngine } from '@ensydo/kernel';
import { MemoryStorage } from '@ensydo/kernel';
import type { StorageAdapter, Transport } from '@ensydo/kernel';
import { project } from '@ensydo/kernel';
import { sodium } from '@ensydo/kernel/sodium';
import { memoryFiles } from './random-account';

/**
 * A57iWmtk: who gets a list's keys and whose keys are taken, against a server that may lie
 * (docs/crypto.md, "Sharing"). A small server for several users, as the real one: members per
 * space, shares between users, the owner-only checks. Its "lies" are made by hand in each test.
 */
export class World {
  records = new Map<string, ServerRecord>();
  fixed = new Set<string>();
  seq = 0;
  /** Members of each list (space ID → user ID → role) */
  spaces = new Map<string, Map<string, SpaceRole>>();
  rekey = new Map<string, string>();
  /** Lists that wait for one new key (`SpaceInfo.oldKey`), and whose people's apps aren't ready */
  oldKey = new Map<string, number>();
  notReady = new Set<string>();
  /** The newest key version each list's owner said they sent (the server's `spaces.key_version`) */
  keyVersions = new Map<string, number>();
  /** Spaces the server lists as something else than a list (a profile) */
  kinds = new Map<string, SpaceKind>();
  /** Who deleted their account, per list they were in */
  deleted = new Map<string, string[]>();
  /** Accounts with no room for another list (or lists they have none for): no handover. */
  full = new Set<string>();
  /** Who is in a group (one not in here: whoever is asked about) */
  groupMembers = new Map<string, Set<string>>();
  /**
   * `made`: the identity generation (below) it was sealed in; `bundled`: it came with an
   * invitation to `group`
   */
  shares: (IncomingShare & {
    to: string;
    made?: number;
    group?: string;
    bundled?: boolean;
  })[] = [];
  /** The generation of identity keys the server holds (PullResponse.identity; reset: 2) */
  identity = 1;
  /** The server's database as it was started or restored (PullResponse.epoch; unset: none) */
  epoch?: string;
  users = new Map<string, UserInfo>();
  /** Lists deleted for good (a push into one says so, as the real server) */
  gone = new Set<string>();
  /** The attachments, by list and ID */
  files: ReturnType<typeof memoryFiles>['files'] = new Map();
  /** Invitations by email (pending shares), by list */
  pending: (PendingInvite & { space: string })[] = [];

  roleOf = (space: string, user: string) => this.spaces.get(space)?.get(user);

  transport(me: string): Transport {
    return {
      files: memoryFiles((space) => (space === me ? 'owner' : this.roleOf(space, me)), this.files)
        .transport,
      pull: async (cursors): Promise<PullResponse> => {
        const mine = [...this.spaces].filter(([, m]) => m.has(me)).map(([id]) => id);
        const records: ServerRecord[] = [];
        const purged: PurgedRecord[] = [];
        const next: Record<string, number> = {};
        for (const space of [me, ...mine]) {
          const since = cursors[space] ?? 0;
          const all = [...this.records.values()]
            .filter((r) => r.space_id === space && r.seq > since)
            .sort((a, b) => a.seq - b.seq);
          records.push(...all.filter((r) => r.ciphertext));
          purged.push(
            ...all
              .filter((r) => !r.ciphertext)
              .map((r) => ({ space_id: r.space_id, id: r.id, seq: r.seq })),
          );
          next[space] = all.at(-1)?.seq ?? since;
        }
        return {
          spaces: [
            { id: me, kind: 'personal', role: 'owner', members: 1 },
            ...mine.map((id) => ({
              id,
              kind: this.kinds.get(id) ?? ('list' as const),
              role: this.roleOf(id, me)!,
              members: this.spaces.get(id)!.size,
              ...(this.rekey.has(id) && this.roleOf(id, me) === 'owner'
                ? { rekey: this.rekey.get(id)! }
                : {}),
              ...(this.oldKey.has(id) && this.roleOf(id, me) === 'owner'
                ? {
                    oldKey: this.oldKey.get(id)!,
                    ...(this.notReady.has(id) ? {} : { oldKeyReady: true as const }),
                  }
                : {}),
              ...(this.deleted.has(id) ? { deleted: this.deleted.get(id)! } : {}),
              ...(this.spaces.get(id)!.size > 1
                ? {
                    owner: [...this.spaces.get(id)!].find(([, r]) => r === 'owner')?.[0],
                    // As the server: changes with who's in it and their keys.
                    membersTag: [...this.spaces.get(id)!]
                      .map(([u, r]) => `${u}:${r}:${this.users.get(u)?.publicKey ?? ''}`)
                      .sort()
                      .join(),
                  }
                : {}),
              ...(this.pending.some((p) => p.space === id && p.invitedBy === me && p.user)
                ? { pendingReady: true as const }
                : {}),
              // As the server (sync.ts staleInvites): an invitation from before both keys.
              ...(this.shares.some(
                (x) =>
                  x.spaceId === id &&
                  x.kind === 'invite' &&
                  x.from.id === me &&
                  (x.made ?? 1) < this.identity &&
                  this.keyed(me) &&
                  this.keyed(x.to),
              )
                ? { resend: true as const }
                : {}),
            })),
          ],
          records,
          purged,
          cursors: next,
          more: false,
          ...(this.identity > 1 ? { identity: this.identity } : {}),
          ...(this.epoch ? { epoch: this.epoch } : {}),
        };
      },
      push: async (req: PushRequest): Promise<PushResponse> => {
        const res: PushResponse = {
          accepted: [],
          conflicts: [],
          purged: [],
          deleted_spaces: [],
          refused: [],
        };
        for (const id of req.delete_spaces ?? []) {
          if (this.spaces.has(id) && this.roleOf(id, me) !== 'owner') {
            res.refused!.push(id);
            continue;
          }
          this.spaces.delete(id);
          this.gone.add(id);
          this.shares = this.shares.filter((s) => s.spaceId !== id);
          for (const [k, r] of this.records) if (r.space_id === id) this.records.delete(k);
          res.deleted_spaces.push(id);
        }
        // As the real server: a tombstone, only of the version given (base_seq), if any.
        for (const p of req.purges ?? []) {
          const key = `${p.space_id}/${p.id}`;
          const cur = this.records.get(key);
          if (!cur) continue;
          if (cur.ciphertext && p.base_seq !== undefined && p.base_seq !== cur.seq) {
            res.conflicts.push(cur);
            continue;
          }
          if (cur.ciphertext)
            this.records.set(key, { ...cur, key_id: '', ciphertext: null!, seq: ++this.seq });
          res.purged.push({ space_id: p.space_id, id: p.id, seq: this.records.get(key)!.seq });
        }
        for (const r of req.records) {
          if (this.gone.has(r.space_id)) {
            if (!res.deleted_spaces.includes(r.space_id)) res.deleted_spaces.push(r.space_id);
            continue;
          }
          if (r.space_id !== me) {
            if (!this.spaces.has(r.space_id)) this.spaces.set(r.space_id, new Map([[me, 'owner']]));
            const role = this.roleOf(r.space_id, me);
            if (role !== 'owner' && role !== 'editor') throw new Error('HTTP 403');
          }
          const key = `${r.space_id}/${r.id}`;
          const cur = this.records.get(key);
          if (cur && !cur.ciphertext) {
            res.purged.push({ space_id: cur.space_id, id: cur.id, seq: cur.seq });
            continue;
          }
          // As the server: create_only counts only in the personal space.
          const fixed = r.space_id === me && !!r.create_only;
          if (
            cur &&
            (cur.seq !== r.base_seq || (r.space_id === me && this.fixed.has(key)) || fixed)
          ) {
            res.conflicts.push(cur);
            continue;
          }
          if (fixed) this.fixed.add(key);
          const rec = {
            space_id: r.space_id,
            id: r.id,
            key_id: r.key_id,
            ciphertext: r.ciphertext,
            seq: ++this.seq,
          };
          this.records.set(key, rec);
          res.accepted.push({ space_id: r.space_id, id: r.id, seq: rec.seq });
        }
        return res;
      },
    };
  }

  /** Whether the server holds a key for the user (none after the identity reset, until they register) */
  keyed = (user: string) => !!this.users.get(user)?.publicKey;

  members(space: string): MembersResponse {
    const m = this.spaces.get(space);
    if (!m) throw new Error('404');
    return {
      members: [...m].map(([id, role]) => ({ ...this.users.get(id)!, role })),
      // As the server: only invitees with a key, and who sent it.
      invited: this.shares
        .filter((s) => s.spaceId === space && s.kind === 'invite' && this.keyed(s.to))
        .map((s) => ({
          ...this.users.get(s.to)!,
          invitedBy: s.from.id,
          ...(s.role ? { role: s.role } : {}),
          ...(s.bundled ? { bundled: true } : s.group ? { groups: [s.group] } : {}),
        })),
      pending: this.pending.filter((p) => p.space === space).map(({ space: _, ...p }) => p),
    };
  }

  /** Adds a share as the real server does (sharing.ts there): owners send keys, members invite. */
  share(
    from: string,
    space: string,
    req: {
      to: string;
      kind: string;
      sealed: string;
      role?: 'editor' | 'viewer';
      group?: string;
      version?: number;
    },
  ) {
    const role = this.roleOf(space, from);
    if (role !== 'owner' && !(req.kind === 'invite' && role === 'editor')) throw new Error('403');
    if (req.kind === 'key' && !this.roleOf(space, req.to)) throw new Error('409');
    if (req.kind === 'invite' && this.roleOf(space, req.to)) throw new Error('409');
    // Because of a group: only someone in it.
    if (req.group && this.groupMembers.get(req.group)?.has(req.to) === false)
      throw Object.assign(new Error('409'), { status: 409 });
    const open = (s: { spaceId: string; to: string; kind: string }) =>
      s.spaceId === space && s.to === req.to && s.kind === 'invite';
    // An editor's invitation doesn't replace someone else's.
    if (req.kind === 'invite' && role === 'editor')
      if (this.shares.some((s) => open(s) && s.from.id !== from)) return;
    // An invitation replaces the one before it.
    if (req.kind === 'invite') this.shares = this.shares.filter((s) => !open(s));
    this.send(from, req.to, space, req.kind as IncomingShare['kind'], req.sealed);
    // As the server: the newest key the owner says they sent (CmUuvtst).
    if (req.kind === 'key' && req.version)
      this.keyVersions.set(space, Math.max(this.keyVersions.get(space) ?? 0, req.version));
    if (req.role === 'viewer') this.shares.at(-1)!.role = 'viewer';
    if (req.group) this.shares.at(-1)!.group = req.group;
  }

  /** A share as it reaches `to`: also one the server made up. */
  send(from: string, to: string, spaceId: string, kind: IncomingShare['kind'], sealed: string) {
    this.shares.push({
      id: `${++this.seq}`,
      spaceId,
      kind,
      from: this.users.get(from)!,
      sealed,
      to,
      made: this.identity,
    });
  }

  /** Marks a list for a new key, as the server: the time, later than any mark before. */
  mark(space: string) {
    this.rekey.set(space, new Date(Date.UTC(2026, 0, 1) + ++this.seq * 1000).toISOString());
  }

  sharing(me: string): SharingApi {
    const { getShares, acceptShare, declineShare } = this.account(me);
    return {
      getShares,
      acceptShare,
      declineShare,
      members: async (id) => this.members(id),
      shareKey: async (space, req) => this.share(me, space, req),
      // As the server: someone who held the list's key goes (removed, left, an invitation
      // withdrawn), so its owner makes a new one (the rekey mark).
      removeMember: async (space, user) => {
        const held =
          this.spaces.get(space)!.delete(user) ||
          this.shares.some((s) => s.spaceId === space && s.to === user && s.kind === 'invite');
        // What they sent goes too, but not the keys (cF2edxRv).
        this.shares = this.shares.filter(
          (s) => s.spaceId !== space || (s.to !== user && (s.from.id !== user || s.kind === 'key')),
        );
        if (held) this.mark(space);
      },
      // As the server: the owner switches a member or an invitation (6p0xZrPZ).
      setRole: async (space, user, role) => {
        const m = this.spaces.get(space)!;
        if (m.get(me) !== 'owner' || user === me) throw new Error('403');
        if (m.has(user)) {
          if (m.get(user) === 'owner') throw new Error('409');
          m.set(user, role);
          return;
        }
        const inv = this.shares.find(
          (s) => s.spaceId === space && s.to === user && s.kind === 'invite',
        );
        if (!inv) throw new Error('409');
        if (role === 'viewer') inv.role = 'viewer';
        else delete inv.role;
      },
      // As the server: a member with no room for the list isn't made its owner.
      checkOwner: async (space, user) => {
        if (this.full.has(user) || this.full.has(space))
          throw Object.assign(new Error('413'), { status: 413 });
      },
      makeOwner: async (space, user, version) => {
        if (this.full.has(user) || this.full.has(space))
          throw Object.assign(new Error('413'), { status: 413 });
        const m = this.spaces.get(space)!;
        if (m.get(me) !== 'owner' || !m.has(user)) throw new Error('403');
        if (version && (this.keyVersions.get(space) ?? 0) > version)
          throw Object.assign(new Error('409'), { status: 409 });
        this.keyVersions.delete(space);
        m.set(me, 'editor');
        m.set(user, 'owner');
      },
      // As the server: the mark goes, unless a newer one came meanwhile, and so does who left
      // (HS7FANsw).
      rekeyed: async (space, seen) => {
        if ((this.rekey.get(space) ?? '') > seen) return;
        this.rekey.delete(space);
        this.deleted.delete(space);
      },
      oldKeyDone: async (space, seen) => {
        if (this.oldKey.get(space) === seen) this.oldKey.delete(space);
      },
    };
  }

  account(me: string): AccountApi {
    return {
      // As the server: with the sender's key now, none from someone without one.
      getShares: async () =>
        this.shares
          .filter((s) => s.to === me && !s.bundled && this.keyed(s.from.id))
          .map(({ to: _, made: __, ...s }) => ({ ...s, from: this.users.get(s.from.id)! })),
      acceptShare: async (id) => {
        const s = this.shares.find((x) => x.id === id && x.to === me);
        if (!s) return false;
        this.shares = this.shares.filter((x) => x !== s);
        if (s.kind === 'invite') this.spaces.get(s.spaceId)!.set(me, s.role ?? 'editor');
        return true;
      },
      declineShare: async (id) => {
        const s = this.shares.find((x) => x.id === id);
        this.shares = this.shares.filter((x) => x.id !== id);
        if (s?.kind === 'invite') this.mark(s.spaceId);
      },
    } as AccountApi;
  }

  /**
   * `old`: with an identity key of the generation before the reset (the `todoiden` label), as
   * apps had before it; `restart` gives it this build's. `as`: an account made elsewhere (the
   * server lost it, say), with its ID and keys.
   */
  async user(name: string, { old = false, as }: { old?: boolean; as?: Account } = {}) {
    const id = as?.id ?? (await newId());
    const masterKey = as?.masterKey ?? (await generateKey());
    // History goes out with each sync, as from the CLI: nothing stays dirty between steps.
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: this.transport(id),
      userId: id,
      masterKey,
      historyHoldMs: 0,
    });
    if (old) {
      // An app from before the reset: its key, and pins that name no generation (1).
      // (The kernel's engine takes them through its test-only `giveIdentity`/`giveIdentityEpoch`.)
      const keys = await oldIdentity(masterKey);
      given(engine).giveIdentity(keys);
      given(engine).giveIdentityEpoch(1);
    }
    /** Another device of this user, or what `storage` holds opened again */
    const device = (storage: StorageAdapter = new MemoryStorage()) =>
      SyncEngine.create({
        storage,
        transport: this.transport(id),
        userId: id,
        masterKey,
        historyHoldMs: 0,
      });
    const info: UserInfo = {
      id,
      email: `${name}@example.org`,
      publicKey: (await engine.identity()).publicKey,
      kemPublicKey: (await engine.kemIdentity()).kemPublicKey,
    };
    this.users.set(id, info);
    const s: Sharer = { engine, api: this.sharing(id), me: id };
    const acct = this.account(id);
    const view = async () => {
      const records = await engine.storage.all();
      const spaces = await engine.spaces();
      return project(records, { spaces: () => spaces });
    };
    const lists = async () => (await view()).lists;
    const titles = async (list: string) =>
      [...(await view()).tasks.values()]
        .filter((t) => t.listId === list)
        .map((t) => t.title)
        .sort();
    /**
     * What a client does after a sync (on this device, or another of this user's): notes
     * owners, takes new keys, says which it holds, re-encrypts, syncs again.
     */
    const housekeeping = async (e: SyncEngine = engine) => {
      const on: Sharer = { engine: e, api: s.api, me: id };
      await e.sync();
      await ensureOwners(on);
      await takeNewKeys(on);
      await rekeyLists(on);
      await resendInvites(on);
      const got = await receiveShares(acct, e, { profiles: false });
      await e.sync();
      await confirmKeyVersions(on);
      const marked = await reencryptLists(on);
      await e.sync();
      return { ...got, marked };
    };
    /** Accepts the invitations waiting for this user. */
    const accept = async () => {
      const { invitations } = await receiveShares(acct, engine, { profiles: false });
      for (const i of invitations) await joinList(acct, engine, i, false);
      await engine.sync();
      return invitations.length;
    };
    /**
     * The app updated after the identity reset: this build's key, registered (PUT /api/identity),
     * then a sync and what follows.
     */
    const restart = async () => {
      given(engine).giveIdentity(null);
      given(engine).giveIdentityEpoch(null);
      info.publicKey = (await engine.identity()).publicKey;
      this.users.set(id, { ...info });
      return housekeeping();
    };
    return {
      id,
      masterKey,
      engine,
      device,
      info,
      s,
      acct,
      lists,
      titles,
      housekeeping,
      accept,
      restart,
    };
  }

  /**
   * The identity reset as migration 037 does it: no public keys any more, and shares sealed to
   * them (new key versions, profiles) gone; invitations stay. Its pulls say generation 2.
   */
  reset() {
    this.identity = 2;
    this.shares = this.shares.filter((s) => s.kind === 'invite');
    for (const [id, u] of this.users) this.users.set(id, { ...u, publicKey: '' });
  }

  /** Someone the server made up, with a key pair it holds. */
  async madeUp(name: string) {
    const id = await newId();
    const mk = await generateKey();
    const keys = { ...(await deriveIdentity(mk)), ...(await deriveKemIdentity(mk)) };
    const info: UserInfo = {
      id,
      email: `${name}@example.org`,
      publicKey: keys.publicKey,
      kemPublicKey: keys.kemPublicKey,
    };
    this.users.set(id, info);
    return { id, info, ...keys };
  }

  /** The server adds someone to a list by itself. */
  addMember(space: string, user: string, role: SpaceRole = 'editor') {
    this.spaces.get(space)!.set(user, role);
  }

  /**
   * Someone deletes their account, as accounts.ts does: lists they own go to `heir` (or whoever
   * is left), and every list they were in says so and gets a rekey mark for its owner.
   */
  deleteUser(user: string, heir?: string) {
    for (const [space, m] of this.spaces) {
      const role = m.get(user);
      if (!role) continue;
      m.delete(user);
      if (role === 'owner') m.set(heir ?? [...m.keys()][0]!, 'owner');
      this.deleted.set(space, [...(this.deleted.get(space) ?? []), user]);
      this.rekey.set(space, 'x');
    }
    this.shares = this.shares.filter((s) => s.to !== user && s.from.id !== user);
  }

  /** What was sealed to `to` that opens with their secret key. */
  async opened(to: Parameters<typeof openFromUser>[2] & { id: string }) {
    const out: unknown[] = [];
    for (const s of this.shares.filter((x) => x.to === to.id))
      out.push(await openFromUser(s.sealed, s.from.publicKey, to));
    return out;
  }
}

interface Account {
  id: string;
  masterKey: Uint8Array;
}

export type Person = Awaited<ReturnType<World['user']>>;

/** The kernel's engine's own test hooks (ensydo-wasm `bind/sync.rs`): another identity, or its own for `null`. */
const given = (engine: SyncEngine) =>
  engine as unknown as {
    giveIdentity(keys: { publicKey: string; secretKey: Uint8Array } | null): void;
    giveIdentityEpoch(epoch: number | null): void;
  };

/** An identity key pair as older builds derived it (label `todoiden`): tests only. */
export async function oldIdentity(masterKey: Uint8Array) {
  const s = await sodium();
  const seed = s.crypto_kdf_derive_from_key(s.crypto_box_SEEDBYTES, 3, 'todoiden', masterKey);
  const kp = s.crypto_box_seed_keypair(seed);
  return { publicKey: await toBase64(kp.publicKey), secretKey: kp.privateKey };
}

export const version = async (p: Person, list: string) =>
  parseKeyId((await p.engine.currentKeyId(list)) ?? '')?.version;
