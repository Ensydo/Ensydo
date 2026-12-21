import type { ViewLinkPerson } from '@ensydo/kernel';

/** Someone on a list's read-only page, as its link names them (never an email) */
export interface SharedPerson {
  id: string;
  name: string;
  initials: string;
  color: string | null;
}

/** Letters from a name: its words' first letters, two at most */
export const lettersOf = (name: string) =>
  name
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

/**
 * A person the page shows: by the link's name, letters and colour; someone it doesn't name (they
 * left the list, or have no name) as `fallback` ("Someone").
 */
export function sharedPerson(
  id: string,
  named: ViewLinkPerson | undefined,
  fallback: string,
): SharedPerson {
  const name = named?.name?.trim() || fallback;
  return {
    id,
    name,
    initials: named?.initials?.trim().toUpperCase() || lettersOf(name),
    color: named?.color ?? null,
  };
}
