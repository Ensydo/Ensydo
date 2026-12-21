/**
 * Activity history (docs/architecture.md, "Activity history"; decisions). The device
 * that changes a task writes what changed into a `log` record of the task's list: who, when, the
 * field, and for short values the old and new one. A chunk collects one device's changes to one
 * list and waits on the device (`HISTORY_HOLD_MS`, `HISTORY_MAX_ENTRIES`) before it's pushed, so
 * the server stores a few small records a day; after the push it never changes. What happens to
 * the list itself (created, renamed, archived, trashed) goes into the same chunks, as entries
 * with `on: 'list'` about the list's ID. History from before chunks existed is worked out from the
 * tasks and lists (created, completed, assigned, archived, deleted) and comments come from the
 * comment records, so neither is copied into a chunk.
 */

/** How long a chunk collects changes before it's pushed (unless flushed: app hidden, logout) */
export const HISTORY_HOLD_MS = 15 * 60_000;
/** A chunk with this many entries is pushed and a new one started */
export const HISTORY_MAX_ENTRIES = 200;
