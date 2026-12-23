import type { Notice } from './feedback.svelte';
import { m } from './i18n';
import { updateNow } from './update-now';

/**
 * The banner for a sync one of the server's limits held back (quotas.ts on the server): it says
 * which, and that the changes stay on the device. Gone once a sync gets everything through.
 */
export const SYNC_LIMIT = 'sync-limit';

const notice = (message: string, detail: string) => ({ key: SYNC_LIMIT, message, detail });

/** For a sync the server refused with this error code; null for other errors. */
export function syncLimitNotice(code: string | undefined): Notice | null {
  if (code === 'storage_full') return notice(m.sync_limit_storage(), m.sync_limit_storage_detail());
  if (code === 'too_many_lists') return notice(m.sync_limit_lists(), m.sync_limit_lists_detail());
  if (code === 'too_many_writes')
    return notice(m.sync_limit_writes(), m.sync_limit_writes_detail());
  // The server no longer syncs with this build (SYNC_PROTOCOL; HTTP 426).
  // Update, not Send feedback: it gets the newer version (update-now.ts; BEDaDKMt).
  if (code === 'update')
    return {
      ...notice(m.sync_update(), m.sync_update_detail()),
      update: true,
      action: { label: m.update_app_short(), run: updateNow },
    };
  return null;
}

/**
 * For lists a sync left out because their owner's account is at the storage limit (the engine's
 * `onFull`; shared lists count for their owner): the user's own account when one of them is
 * theirs, else a shared list's owner. `roles`: the user's role in the lists they're in; one the
 * server hasn't listed yet is their own (made on this device). Null when nothing was left out.
 */
export function storageFullNotice(full: string[], roles: ReadonlyMap<string, string>) {
  if (!full.length) return null;
  if (full.some((id) => (roles.get(id) ?? 'owner') === 'owner'))
    return syncLimitNotice('storage_full');
  return notice(m.sync_limit_shared_storage(), m.sync_limit_shared_storage_detail());
}

/**
 * For changes the server refused by themselves while everything else synced (the engine's
 * `onRefused`). Null when it took them all.
 */
export function changesRefusedNotice(count: number): Notice | null {
  return count ? notice(m.sync_refused(), m.sync_refused_detail()) : null;
}
