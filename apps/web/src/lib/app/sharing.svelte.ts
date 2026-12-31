import {
  acceptShareRequest,
  completePendingInvites,
  declineShareRequest,
  maintainViewLinks,
  confirmKeyVersions,
  ensureOwners,
  joinList,
  receiveChangedShares,
  reencryptLists,
  registerIdentity,
  rekeyLists,
  resendInvites,
  takeNewKeys,
  type IncomingShare,
  type Invitation,
  type Me,
  type ShareRequest,
  type SharesSeen,
  type SpaceInfo,
  type SyncEngine,
  type ViewLinkPerson,
} from '@ensydo/kernel';
import { agentNames } from '../agent-names.svelte';
import { memberNews, ownerNews, type MemberNews } from '../activity';
import * as api from '../api';
import { getSealedItem, onLocalSealer, setSealedItem } from '../sealed-local';
import type { Profiles } from './profiles.svelte';

const MEMBERS_KEY = 'ensydo:members';
/** This user's role in each shared list at the last sync, to tell when one was handed to them */
const ROLES_KEY = 'ensydo:roles';
/**
 * How long a shared list's member list counts as fresh from a server that sends no `membersTag`
 * (it's refetched sooner if the count changes).
 */
const MEMBERS_TTL_MS = 10 * 60 * 1000;

/** Someone in a shared list: who tasks can be assigned to. */
export interface Member {
  id: string;
  email: string | null;
  /** Their public key, for sending them this user's profile (missing in older copies) */
  publicKey?: string;
  /** Their post-quantum key (oy3ABmLw), for the same; missing until their app registered one */
  kemPublicKey?: string | null;
  /** An agent: the person it belongs to (docs/decisions.md, "Agents") */
  agentOf?: string | null;
  /** (6p0xZrPZ) Only watches: reads the list, doesn't write (a routine they watch) */
  role?: 'viewer';
}

/** Members of shared lists, kept for offline starts (emails and user IDs only). */
export function readMembers(): Record<string, Member[]> {
  try {
    // Sealed (sealed-local.ts): none until the storage key has loaded.
    return JSON.parse(getSealedItem(MEMBERS_KEY) ?? '{}') as Record<string, Member[]>;
  } catch {
    return {};
  }
}

/**
 * Whether a shared list's members fetched before still hold: the pull's `membersTag` is the one
 * they came with. From a server without tags: as many as the pull counts, fetched lately.
 */
export function membersFresh(
  space: Pick<SpaceInfo, 'members' | 'membersTag'>,
  known: Member[] | undefined,
  tag: string | undefined,
  fetchedAt: number | undefined,
  now = Date.now(),
): boolean {
  if (!known) return false;
  if (space.membersTag !== undefined) return tag === space.membersTag;
  return known.length === space.members && now - (fetchedAt ?? 0) < MEMBERS_TTL_MS;
}

/** What Sharing needs from the app. */
export interface SharingHost {
  readonly me: Me | null;
  readonly engine: SyncEngine | null;
  changed(): void;
  syncNow(): Promise<unknown>;
}

/** Shared lists: roles and members, invitations, key versions from owners, the profile exchange. */
export class Sharing {
  /** Lists other users shared with this user, waiting for an answer. */
  invitations = $state<Invitation[]>([]);
  /**
   * Share requests (servers without user discovery, yHxA385P): someone wants to share a list with
   * this user's address; waiting for an answer, or `accepted` until the invitation comes.
   */
  requests = $state<ShareRequest[]>([]);
  /** Spaces with this user's role and their member count, from the last sync. */
  spaces = $state<SpaceInfo[]>([]);
  /** People who deleted their account, from any list's `deleted` (shown as "Deleted user"). */
  deletedUsers = $derived(new Set(this.spaces.flatMap((s) => s.deleted ?? [])));
  /** Members of each shared list by list ID (lists only this user is in have none). */
  members = $state<Record<string, Member[]>>(readMembers());
  private membersAt = new Map<string, number>();
  /** Each shared list's `membersTag` when its members were fetched (this start). */
  private membersTags = new Map<string, string>();
  /** The shares as last fetched (this start): fetched again only when the pull says they changed. */
  private sharesSeen: SharesSeen | undefined;
  private identityRegistered = false;

  constructor(
    private readonly host: SharingHost,
    private readonly profiles: Profiles,
  ) {
    // Sealed with the storage key: read again once it's loaded (sealed-local.ts).
    onLocalSealer(() => {
      const kept = readMembers();
      if (!Object.keys(this.members).length) this.members = kept;
      for (const id of Object.keys(kept)) this.#seenSpaces.add(id);
    });
  }

  /** Who a task of this list can be assigned to: its members if it's shared, else nobody. */
  membersOf(listId: string): Member[] {
    return this.members[listId] ?? [];
  }

  /** The refresh under way: the next waits for it. */
  #refreshing: Promise<void> = Promise.resolve();

  /**
   * Fetches the members of shared lists that are new, changed or not fetched for a while. One at
   * a time: two syncs' refreshes side by side (a login's first sync and the next) each found a
   * list unfetched, and the later one, seeing it marked seen by the other meanwhile, told all its
   * members as joined (UvCJHbIa).
   */
  refreshMembers(): Promise<void> {
    const run = this.#refreshing.then(() => this.#refreshMembers());
    this.#refreshing = run.catch(() => {});
    return run;
  }

  async #refreshMembers() {
    const next: Record<string, Member[]> = {};
    const before = this.members;
    for (const s of this.spaces) {
      if (s.kind !== 'list') continue;
      if (s.members < 2) {
        // Shared before, and the others have gone: they left.
        if (before[s.id]) this.#news(s.id, before[s.id], [], s.role === 'owner');
        continue;
      }
      const known = this.members[s.id];
      const fresh = membersFresh(s, known, this.membersTags.get(s.id), this.membersAt.get(s.id));
      if (known && fresh) {
        next[s.id] = known;
        continue;
      }
      try {
        const res = await api.getMembers(s.id);
        const fetched = res.members.map((u) => ({
          id: u.id,
          email: u.email,
          publicKey: u.publicKey,
          kemPublicKey: u.kemPublicKey ?? null,
          agentOf: u.agentOf ?? null,
          ...(u.role === 'viewer' ? { role: 'viewer' as const } : {}),
        }));
        next[s.id] = fetched;
        this.membersAt.set(s.id, Date.now());
        if (s.membersTag !== undefined) this.membersTags.set(s.id, s.membersTag);
        // A list that wasn't shared yet had only this user in it. Its owner hears who joined and
        // left; the others who left (GDzc6Y7D), the owner's invitations aren't their news.
        this.#news(
          s.id,
          known ?? (this.#seenSpaces.has(s.id) ? [] : undefined),
          fetched,
          s.role === 'owner',
        );
      } catch {
        // Offline, or just left the list: keep what we knew until the next sync.
        if (known) next[s.id] = known;
      }
    }
    this.members = next;
    setSealedItem(MEMBERS_KEY, JSON.stringify(next));
    // Seen with its members, or unshared: a list whose members couldn't be fetched isn't, else
    // its members would all be news on the next refresh (teHU5pGk).
    for (const s of this.spaces)
      if (s.kind !== 'list' || s.members < 2 || next[s.id]) this.#seenSpaces.add(s.id);
  }

  /** Tells about lists handed to this user since the last sync (kept across restarts). */
  #roles() {
    const me = this.host.me?.id;
    if (!me) return;
    let before: Record<string, string> = {};
    try {
      before = JSON.parse(localStorage.getItem(ROLES_KEY) ?? '{}') as Record<string, string>;
    } catch {
      // Unreadable: nothing to compare with this time.
    }
    const after = Object.fromEntries(
      this.spaces.filter((s) => s.kind === 'list' && s.members > 1).map((s) => [s.id, s.role]),
    );
    const news = ownerNews(before, after, me);
    if (news.length) this.memberNews = [...this.memberNews, ...news];
    localStorage.setItem(ROLES_KEY, JSON.stringify(after));
  }

  /** Lists in the spaces of an earlier refresh on this device (so a first share is news) */
  #seenSpaces = new Set<string>(Object.keys(readMembers()));
  /** Who joined or left lists this user owns (left: any list they're in), for ActivityWatch */
  memberNews = $state.raw<MemberNews[]>([]);

  #news(listId: string, before: Member[] | undefined, after: Member[], owner: boolean) {
    const me = this.host.me?.id;
    if (!me) return;
    const news = memberNews(listId, before, after, me).filter((n) => owner || n.kind === 'left');
    if (news.length) this.memberNews = [...this.memberNews, ...news];
  }

  /**
   * Sharing housekeeping after a sync: the public key on the server, the spaces' roles, members,
   * the profile exchange, new key versions from list owners (stored right away if the sender's key
   * is the one we know), and invitations (shown in the sidebar). One at a time, like
   * `refreshMembers`: two syncs' housekeeping side by side (an accept's sync and the one the
   * server's "sync" event started) both took the same profile share, and the second's accept
   * got a 404 that ended its housekeeping early (770coNuj).
   */
  sync(): Promise<void> {
    const run = this.#syncing.then(() => this.#sync());
    this.#syncing = run.catch(() => {});
    return run;
  }

  #syncing: Promise<void> = Promise.resolve();

  async #sync() {
    const engine = this.host.engine;
    if (!engine || engine.locked) return;
    if (!this.identityRegistered) {
      await registerIdentity(api.account, engine);
      this.identityRegistered = true;
    }
    this.spaces = await engine.spaces();
    this.#roles();
    await this.refreshMembers();
    const sharer = { engine, api: api.sharing, me: this.host.me!.id };
    // Lists this device has no owner record for: their owner, noted once; and the
    // new owner of a list whose owner deleted their account (before rekeyLists: it may be us).
    // Sent soon, whatever fails below: nothing else may sync for a long while.
    if (await ensureOwners(sharer)) this.host.changed();
    // After the identity reset: the new keys of the people in shared lists, as they come.
    if (await takeNewKeys(sharer)) this.host.changed();
    // Someone who held a key went (left, an invitation declined, an account deleted, a removal
    // whose app stopped): new keys for the lists this user owns that they were in.
    const rekeyed = await rekeyLists(sharer);
    // Read-only links of lists this user owns: turned off once expired, sealed again after a new
    // key version or a changed name (core view-links.ts).
    const links = await maintainViewLinks({
      ...sharer,
      links: api.viewLinks,
      people: async (id) => this.linkPeople(id),
    });
    // Someone this user invited by email can get the invitation now (pending shares).
    const invited =
      (await completePendingInvites(sharer)) +
      // Invitations sealed to keys from before the identity reset, sent again to the new ones.
      (await resendInvites(sharer));
    // A failure is told at the end: it doesn't hold back the invitations and what follows.
    const failed: unknown[] = [];
    const profileChanged = await this.profiles
      .sync(
        this.members,
        this.spaces.every((s) => s.kind !== 'list' || s.members < 2 || !!this.members[s.id]),
      )
      .catch((err: unknown) => {
        failed.push(err);
        return false;
      });
    const { received, seen } = await receiveChangedShares(
      api.account,
      engine,
      { profiles: true },
      this.sharesSeen,
    );
    this.sharesSeen = seen;
    if (received) {
      this.invitations = received.invitations;
      this.requests = received.requests;
    }
    // Groups (gpdH6hma): their module loads with the first sync, not at app start.
    const grouped = await import('../groups.svelte')
      .then((g) => g.syncGroups(!!received))
      .catch(() => false);
    // Which key version this user holds, in the lists they're in; and in lists this user owns,
    // what's still under an older one, once everyone holds the newest (YVQr8X52).
    const confirmed = await confirmKeyVersions(sharer);
    const reencrypted = await reencryptLists(sharer);
    if (
      profileChanged ||
      received?.gotKeys ||
      rekeyed ||
      links ||
      invited ||
      confirmed ||
      reencrypted ||
      grouped
    )
      this.host.changed();
    if (failed.length) throw failed[0];
  }

  /**
   * Who a list's read-only link names (core view-links.ts): this user and the list's members, by
   * the names, letters and colours of their profiles, never an email.
   */
  linkPeople(listId: string): ViewLinkPerson[] {
    const me = this.host.me?.id;
    const ids = [...new Set([me, ...(this.members[listId] ?? []).map((u) => u.id)])].filter(
      (id): id is string => !!id,
    );
    return ids.map((id) => {
      const p = this.profiles.of(id);
      return {
        id,
        name: p?.name || agentNames.byId[id] || undefined,
        initials: p?.initials || undefined,
        color: p?.color || undefined,
      };
    });
  }

  /**
   * Joins a list someone shared: their key goes into this user's key records, then the server
   * adds the membership and the next sync brings the list. Remembers the sender's key (as
   * verified if the user compared fingerprints).
   */
  async accept(share: IncomingShare, verified: boolean) {
    await joinList(api.account, this.host.engine!, share, verified);
    this.invitations = this.invitations.filter((i) => i.id !== share.id);
    // Lists inside it are joined on this sync.
    await this.host.syncNow();
  }

  async decline(share: IncomingShare) {
    await api.account.declineShare(share.id);
    this.invitations = this.invitations.filter((i) => i.id !== share.id);
  }

  /**
   * Accepts a share request: the inviter's invitation for that list, from that key, is then joined
   * when it comes (core share-requests.ts). Shown as accepted at once. `trusted`: the
   * security code the user was shown with the warning that the inviter's key changed; without it
   * such a key is refused.
   */
  async acceptRequest(request: ShareRequest, trusted?: string) {
    const engine = this.host.engine!;
    const ok = await acceptShareRequest(api.account, engine, request, undefined, trusted);
    this.requests = ok
      ? this.requests.map((r) => (r.id === request.id ? { ...r, accepted: true as const } : r))
      : this.requests.filter((r) => r.id !== request.id);
    this.sharesSeen = undefined;
  }

  async declineRequest(request: ShareRequest) {
    await declineShareRequest(api.account, request);
    this.requests = this.requests.filter((r) => r.id !== request.id);
    this.sharesSeen = undefined;
  }

  reset() {
    setSealedItem(MEMBERS_KEY, null);
    localStorage.removeItem(ROLES_KEY);
    this.members = {};
    this.membersAt.clear();
    this.membersTags.clear();
    this.sharesSeen = undefined;
    // Lists seen before a logout aren't news to the next login (teHU5pGk).
    this.#seenSpaces.clear();
    this.memberNews = [];
    this.invitations = [];
    this.requests = [];
    this.spaces = [];
    this.identityRegistered = false;
    void import('../groups.svelte').then((g) => g.groups.reset());
  }
}
