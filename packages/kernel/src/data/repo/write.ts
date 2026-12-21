/**
 * `deletedAt` of an entry turned into a tombstone (TRASH_DAYS after it was deleted). Far in the
 * future, so clients from before tombstones, which drop entries deleted more than TRASH_DAYS ago,
 * keep it (docs/decisions.md).
 */
export const PRUNED = '9999-12-31T00:00:00.000Z';

/** Items and lists stay in the trash this long before they're purged. */
export const TRASH_DAYS = 30;
