import type { SpaceInfo } from '@ensydo/kernel';
import type { Member } from './app/sharing.svelte';

/** A pick that deletes the list for everyone rather than handing it over. */
export const DELETE_FOR_ALL = '';

/** A shared list this user owns, with the people who could take it over. */
export interface OwnedList {
  id: string;
  heirs: Member[];
}

/**
 * The shared lists this user owns that must be decided on before the account goes (the server
 * refuses unless each is; 7Pck1ZTq), each with the members who could take it over: not this
 * user, not an agent. A list with nobody to take it has nothing to decide. The Rust core's
 * `screens::delete_account` does the same (`delete-account.fixture.json`).
 */
export function ownedLists(
  spaces: readonly SpaceInfo[],
  membersOf: (list: string) => readonly Member[],
  me: string | undefined,
): OwnedList[] {
  return spaces
    .filter((s) => s.kind === 'list' && s.role === 'owner' && s.members > 1)
    .map((s) => ({
      id: s.id,
      heirs: membersOf(s.id).filter((p) => p.id !== me && !p.agentOf),
    }))
    .filter((l) => l.heirs.length);
}

/** Who takes list `l` over as picked: the first heir until another is picked ('' deletes it). */
export const pickOf = (l: OwnedList, picks: Record<string, string>) => {
  const pick = picks[l.id];
  // A pick for someone no longer in the list (they left while the form was open) is no pick.
  return pick === DELETE_FOR_ALL || l.heirs.some((h) => h.id === pick) ? pick! : l.heirs[0]!.id;
};

/** What the server is told of each list: who keeps it, or `null` to delete it. */
export const handovers = (owned: readonly OwnedList[], picks: Record<string, string>) =>
  owned.map((l) => {
    const to = pickOf(l, picks);
    return { list: l.id, to: to === DELETE_FOR_ALL ? null : to };
  });
