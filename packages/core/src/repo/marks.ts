/**
 * Per-user records: read and seen marks, devices, reminders seen, follows and notify levels.
 * Split out of repo.ts, which re-exports all of them.
 */
import {
  deviceRecordId,
  followRecordId,
  lookedRecordId,
  notifyRecordId,
  readRecordId,
  reminderSeenRecordId,
  seenRecordId,
} from '../keys';
import {
  PAYLOAD_SCHEMA,
  type ReadPayload,
  type DevicePayload,
  type ReminderSeenPayload,
  type LookedPayload,
  type SeenPayload,
  type FollowPayload,
  type NotifyPayload,
  type NotifyLevel,
} from '../schema';
import { setFields } from '../merge';
import type { SyncEngine } from '../sync/engine';
import { fresh } from './write';
import { currentDate } from '../host';

/** Notes that the user has read a task's comments up to `at` (now by default). */
export async function markRead(
  engine: SyncEngine,
  itemId: string,
  at = currentDate().toISOString(),
): Promise<void> {
  const id = await readRecordId(engine, itemId);
  const known = (await engine.personalRecord(id))?.payload;
  // Already read that far: nothing to write (or sync).
  if (known?.type === 'read' && known.fields.at >= at) return;
  const next = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) =>
    cur?.type === 'read'
      ? setFields(cur, { at }, next)
      : ({
          type: 'read',
          schema: PAYLOAD_SCHEMA,
          ...fresh<ReadPayload['fields']>({ item: itemId, at }, next(''), {}),
        } as ReadPayload),
  );
}

/**
 * Notes that the user has seen activity up to these sync positions (space → seq): only spaces
 * where that's further than known, so a mark that didn't move writes (and syncs) nothing.
 */
export function markSeen(engine: SyncEngine, marks: Record<string, number>): Promise<void> {
  return markSpaces(engine, 'seen', marks);
}

/**
 * Notes that the user has looked at these spaces' news in Updates › For you up to these sync
 * positions (space → seq), as markSeen.
 */
export function markLooked(engine: SyncEngine, marks: Record<string, number>): Promise<void> {
  return markSpaces(engine, 'looked', marks);
}

async function markSpaces(
  engine: SyncEngine,
  type: 'seen' | 'looked',
  marks: Record<string, number>,
): Promise<void> {
  const epoch = await engine.epoch();
  for (const [space, seq] of Object.entries(marks)) {
    if (space === engine.personalSpace || !(seq > 0)) continue;
    const id = await (type === 'seen' ? seenRecordId : lookedRecordId)(engine, space, epoch);
    const known = (await engine.personalRecord(id))?.payload;
    if (known?.type === type && known.fields.seq >= seq) continue;
    const next = engine.editClock();
    await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) =>
      cur?.type === type
        ? cur.fields.seq >= seq
          ? cur
          : setFields(cur, { seq }, next)
        : ({
            type,
            schema: PAYLOAD_SCHEMA,
            ...fresh<SeenPayload['fields']>({ space, seq }, next(''), {}),
          } as SeenPayload | LookedPayload),
    );
  }
}

/**
 * Puts this device on the user's list of their own devices (own-edits.ts): its device ID and
 * kind (`ua`, a coarse name like "Android app"), written once and again only when the kind
 * changes (true: written). The server sees one more opaque record in the personal space.
 */
export async function registerDevice(engine: SyncEngine, kind: string): Promise<boolean> {
  const ua = kind.slice(0, 32);
  const device = engine.hlc.device;
  const id = await deviceRecordId(engine, device);
  const known = (await engine.personalRecord(id))?.payload;
  if (known?.type === 'device' && known.fields.ua === ua) return false;
  const next = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) =>
    cur?.type === 'device'
      ? cur.fields.ua === ua
        ? cur
        : setFields(cur, { ua }, next)
      : ({
          type: 'device',
          schema: PAYLOAD_SCHEMA,
          ...fresh<DevicePayload['fields']>({ device, ua }, next(''), {}),
        } as DevicePayload),
  );
  return true;
}

/** Notes that the user has seen a task's reminder due at `at` (ms), and any before it. */
export async function markReminderSeen(
  engine: SyncEngine,
  itemId: string,
  at: number,
): Promise<void> {
  const id = await reminderSeenRecordId(engine, itemId);
  const known = (await engine.personalRecord(id))?.payload;
  if (known?.type === 'reminderSeen' && known.fields.at >= at) return;
  const next = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) =>
    cur?.type === 'reminderSeen'
      ? cur.fields.at >= at
        ? cur
        : setFields(cur, { at }, next)
      : ({
          type: 'reminderSeen',
          schema: PAYLOAD_SCHEMA,
          ...fresh<ReminderSeenPayload['fields']>(
            { item: itemId, at: Math.round(at) },
            next(''),
            {},
          ),
        } as ReminderSeenPayload),
  );
}

/** Follows a task (true) or not (false) on purpose, whatever the defaults say (activity.ts). */
export async function setFollow(engine: SyncEngine, itemId: string, on: boolean): Promise<void> {
  const id = await followRecordId(engine, itemId);
  const next = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) =>
    cur?.type === 'follow'
      ? setFields(cur, { on }, next)
      : ({
          type: 'follow',
          schema: PAYLOAD_SCHEMA,
          ...fresh<FollowPayload['fields']>({ item: itemId, on }, next(''), {}),
        } as FollowPayload),
  );
}

/** How much of a list's activity this user is notified of ('default': as the settings say). */
export async function setNotifyLevel(
  engine: SyncEngine,
  listId: string,
  level: NotifyLevel,
): Promise<void> {
  const id = await notifyRecordId(engine, listId);
  const next = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) =>
    cur?.type === 'notify'
      ? setFields(cur, { level }, next)
      : ({
          type: 'notify',
          schema: PAYLOAD_SCHEMA,
          ...fresh<NotifyPayload['fields']>({ list: listId, level }, next(''), {}),
        } as NotifyPayload),
  );
}
