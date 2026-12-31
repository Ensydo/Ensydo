/**
 * Notices of invitations to shared lists while the app is in the background. This device tells of
 * each list once (vC9O7W9Q), by name from a hidden tab (ActivityWatch.svelte); the server's push
 * (AbsnXt3G, service-worker/push.ts) tells only that there is one.
 */

/** The tag of the push's notification: a newer one takes its place. */
export const INVITATION_TAG = 'invitation';

/** The tag of the one a hidden tab shows by name. */
export const namedTag = (shareId: string) => `invite:${shareId}`;

/** How long after a hidden tab told by name a push is about the same invitation. */
const SAME_MS = 15_000;

/** Whether the notification is a hidden tab's by name, shown just now. */
export function toldByName(n: Pick<Notification, 'tag' | 'data'>, now: number): boolean {
  const at = (n.data as { at?: number } | null)?.at;
  return n.tag.startsWith(namedTag('')) && at !== undefined && now - at < SAME_MS;
}

const KEY = (userId: string) => `ensydo:invites-told:${userId}`;

/** How long a list stays told once its invitation is gone: withdrawn and sent again isn't news. */
const KEEP_MS = 24 * 60 * 60 * 1000;

/** The lists told about on this device, with when their invitation was last there. */
function toldBefore(userId: string): Record<string, number> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY(userId)) ?? '{}');
    // (An array: the invitations' IDs, as kept before.)
    if (kept && typeof kept === 'object' && !Array.isArray(kept))
      return kept as Record<string, number>;
  } catch {
    // Unreadable: start over.
  }
  return {};
}

/** The lists among `open` (those with an invitation) not told yet; from now on they count as told. */
export function newInvitations(userId: string, open: string[], now = Date.now()): string[] {
  const told = toldBefore(userId);
  const fresh = open.filter((id) => !(id in told));
  const keep = Object.entries(told).filter(([, at]) => now - at < KEEP_MS);
  const next = Object.fromEntries([...keep, ...open.map((id) => [id, now] as const)]);
  if (Object.keys(next).length) localStorage.setItem(KEY(userId), JSON.stringify(next));
  else localStorage.removeItem(KEY(userId));
  return fresh;
}
