import {
  canSeal,
  ensureProfile,
  profileKeySettled,
  sealSpaceKey,
  type Me,
  type SyncEngine,
  randomUuid,
  vouched,
} from '@ensydo/kernel';
import * as api from '../api';
import { agentNames } from '../agent-names.svelte';
import { displayName } from '../people';
import type { Profile, View } from '../tasks';
import type { Member } from './sharing.svelte';

/** What Profiles needs from the app. */
export interface ProfilesHost {
  me: (Me & { local?: boolean }) | null;
  readonly engine: SyncEngine | null;
}

/** The user's own profile and the profiles others shared (names and pictures). */
export class Profiles {
  /** This user's profile space (its ID comes from the server once, then from here). */
  space = $state<string | null>(null);
  /** Profiles from the local data (MainApp hands them over from its projection) */
  people = $state.raw<Pick<View, 'profiles' | 'profileSpaces'>>({
    profiles: new Map(),
    profileSpaces: new Map(),
  });
  /**
   * Whom this user's profile last went to and who was in their shared lists, so the server is only
   * asked again when they change; null until a run has checked the profile's members, so each start
   * of the app checks them once
   */
  private sentTo: string | null = null;

  constructor(private readonly host: ProfilesHost) {}

  /**
   * This user's own profile space as far as this device remembers it, before `sync` has run (it
   * waits for the engine and the first server round trip): the name and picture show as soon as
   * the local data is read, not after the first sync (1pY9dUCR).
   */
  private known(userId: string): string | null {
    try {
      return localStorage.getItem(`ensydo:profile-space:${userId}`);
    } catch {
      return null;
    }
  }

  /** A user's profile: this user's own, or one someone shared with them. */
  of(userId: string | null | undefined): Profile | undefined {
    if (!userId) return undefined;
    const own = userId === this.host.me?.id;
    const space = own ? (this.space ?? this.known(userId)) : this.people.profileSpaces.get(userId);
    return space ? this.people.profiles.get(space) : undefined;
  }

  /** What a user is called: their profile's name, else (an agent of this user's) its name, else their email's first part. */
  nameOf(userId: string | null | undefined, email: string | null | undefined): string {
    return this.of(userId)?.name || (userId && agentNames.byId[userId]) || displayName(email);
  }

  reset() {
    this.space = null;
    this.sentTo = null;
  }

  /**
   * This user's profile: its space and record exist, and it's shared with everyone they share a
   * list with (and no one else). `members` are the people in the user's shared lists,
   * `complete` whether every shared list's are known (else nobody is taken out in this run: they
   * may be in one of the others). Returns whether something changed locally.
   */
  async sync(members: Record<string, Member[]>, complete = true): Promise<boolean> {
    const engine = this.host.engine!;
    const me = this.host.me;
    if (!me) return false;
    let changed = false;
    const key = `ensydo:profile-space:${me.id}`;
    if (!this.space) {
      // Local mode: no server hands out the space's ID, so it's made here.
      this.space =
        localStorage.getItem(key) ??
        (this.host.me?.local ? randomUuid() : await api.profileSpace());
      localStorage.setItem(key, this.space);
      await ensureProfile(engine, this.space);
      changed = true;
    }
    const space = this.space;
    if (me.local) return changed;
    // Everyone in a shared list with this user gets the profile's key, once they have a key (not
    // yet, after the identity reset: then they keep what they have and get it after), and only
    // when one of those lists names them with that key (its member record, as for list keys): the
    // server's word that someone is in a list isn't enough.
    const people: Record<string, Member> = {};
    // (With the key the list names: the server may give another one elsewhere.)
    const named = new Map<string, { id: string; email: Member['email']; publicKey: string }>();
    for (const [listId, list] of Object.entries(members))
      for (const u of list) {
        if (u.id === me.id) continue;
        people[u.id] = u;
        // Both keys (share box v2): someone without a post-quantum key yet gets it later.
        if (!canSeal(u) || named.has(u.id)) continue;
        const user = {
          id: u.id,
          email: u.email,
          publicKey: u.publicKey,
          kemPublicKey: u.kemPublicKey,
        };
        if (await vouched(engine, listId, user)) named.set(u.id, user);
      }
    // Both whom it goes to and everyone in a shared list: the profile's people follow both.
    const sentTo = `${[...named.keys()].sort().join()}|${Object.keys(people).sort().join()}`;
    if (sentTo === this.sentTo) return changed;
    const { members: inProfile, invited } = await api.getMembers(space);
    const has = new Set([...inProfile, ...invited].map((u) => u.id));
    let waiting = false;
    for (const user of named.values()) {
      if (has.has(user.id)) continue;
      // Not a key that may still lose to one another device made: sent after the next sync.
      if (!(await profileKeySettled(engine, space))) {
        waiting = true;
        break;
      }
      const sealed = await sealSpaceKey(engine, space, user);
      await api.shareKey(space, { to: user.id, kind: 'profile', sealed });
    }
    // No shared list with them any more: they don't get updates.
    if (complete)
      for (const u of [...inProfile, ...invited])
        if (u.id !== me.id && !people[u.id]) await api.removeMember(space, u.id);
    if (!waiting && complete) this.sentTo = sentTo;
    return changed;
  }
}
