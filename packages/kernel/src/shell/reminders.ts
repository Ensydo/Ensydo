import { kernelFunction } from '../port';

import type { StorageAdapter } from '../types/sync/storage';
import type * as $encoding from '../types/encoding';

const toBase64 = kernelFunction<typeof $encoding.toBase64>('encoding.ts', 'toBase64');
const fromBase64 = kernelFunction<typeof $encoding.fromBase64>('encoding.ts', 'fromBase64');

const META_REMINDER_KEY = 'reminderKey2';
/** The one from before (todo's labels, legacy-labels.ts); held `reminderKey`'s name then */
const META_OLD_REMINDER_KEY = 'reminderKey';

/**
 * Keeps the reminder key on the device, so the service worker can match a push to its task
 * while the app is locked or offline. No weaker than the records: those are stored decrypted
 * next to it, and the key only links the server's tokens to them. `oldKey`: the one from before,
 * for what was sent with its tokens (findReminder).
 */
export async function rememberReminderKey(
  storage: StorageAdapter,
  key: Uint8Array,
  oldKey?: Uint8Array,
) {
  for (const [meta, k] of [
    [META_REMINDER_KEY, key],
    [META_OLD_REMINDER_KEY, oldKey],
  ] as const) {
    if (!k) continue;
    const value = await toBase64(k);
    if ((await storage.getMeta(meta)) !== value) await storage.setMeta(meta, value);
  }
}

/** The reminder key this device kept, if it was unlocked since it got a build with its labels. */
export async function storedReminderKey(storage: StorageAdapter): Promise<Uint8Array | null> {
  const value = await storage.getMeta(META_REMINDER_KEY);
  return value ? fromBase64(value) : null;
}

/** The one from before this device kept (todo's labels), for findReminder's `oldKey`. */
export async function storedOldReminderKey(storage: StorageAdapter): Promise<Uint8Array | null> {
  const value = await storage.getMeta(META_OLD_REMINDER_KEY);
  return value ? fromBase64(value) : null;
}
