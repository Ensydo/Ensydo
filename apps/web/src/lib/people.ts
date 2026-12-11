import type { SpaceInfo } from '@ensydo/core';
import { m } from './i18n';

/** How other users (members of shared lists) are shown: the server only knows their email. */

/** The part before the @, or the whole thing. */
export const displayName = (email: string | null | undefined): string =>
  (email ?? '').split('@')[0] || (email ?? '');

/** Up to two letters for an avatar: "christoph.schorn@…" → "CS". */
export function initials(email: string | null | undefined): string {
  return (
    displayName(email)
      .split(/[._\-\s]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]!.toUpperCase())
      .join('') || '?'
  );
}

/** What the app knows of who is in a list: the spaces from the last sync, the shared lists' members. */
export interface WhoIsIn {
  readonly me: { id: string } | null;
  readonly spaces: Pick<SpaceInfo, 'id' | 'members'>[];
  readonly members: Record<string, { id: string }[]>;
}

/**
 * Whether someone is known not to be in a list now: they left, were taken out or deleted their
 * account (the server forgets who deleted theirs once the owner made a new key, HS7FANsw). The
 * list has nobody but this user any more, or its members as last fetched (all of them) don't
 * include them. False when that isn't known: members not fetched yet, a list not synced yet.
 */
export function formerMember(
  at: WhoIsIn,
  listId: string | null | undefined,
  userId: string,
): boolean {
  if (!listId || userId === at.me?.id) return false;
  const space = at.spaces.find((s) => s.id === listId);
  if (!space) return false;
  if (space.members < 2) return true;
  const known = at.members[listId];
  return !!known && known.length === space.members && !known.some((u) => u.id === userId);
}

/**
 * What someone is called whose name isn't known (no profile, no email): "Former member" once
 * they're known not to be in the list (formerMember), else "Someone".
 */
export const unnamed = (at: WhoIsIn, listId: string | null | undefined, userId: string): string =>
  formerMember(at, listId, userId) ? m.user_former_member() : m.comment_someone();
