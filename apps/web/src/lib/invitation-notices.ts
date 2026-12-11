/**
 * Which invitations to shared lists this device has told the user about already (vC9O7W9Q): a new
 * one gets a notification while the app is in the background, once. Kept per user, and only for
 * invitations still open.
 */

const KEY = (userId: string) => `ensydo:invites-told:${userId}`;

/** The IDs among `open` not told yet; from now on they count as told. */
export function newInvitations(userId: string, open: string[]): string[] {
  let told: string[] = [];
  try {
    told = JSON.parse(localStorage.getItem(KEY(userId)) ?? '[]') as string[];
  } catch {
    // Unreadable: start over.
  }
  const fresh = open.filter((id) => !told.includes(id));
  if (fresh.length || told.length !== open.length) {
    if (open.length) localStorage.setItem(KEY(userId), JSON.stringify(open));
    else localStorage.removeItem(KEY(userId));
  }
  return fresh;
}
