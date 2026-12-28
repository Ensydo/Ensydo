import { MERGE_STRATEGIES } from '../data/merge';
export { MERGE_STRATEGIES };
import type { FieldPayload, Payload, Stamped } from './schema';
type Strategy = 'lww' | 'entries' | 'text' | 'max';
/** The time of a value: `ts` or the record's `t`; '' for one never set, which loses to any. */
export declare function timeOf(s: Stamped, name: string): string;
/**
 * The profile space a contact record names the old way (YfK36e1f): by an app from before profile
 * keys were stored apart, whose key may then be with the list keys (SyncEngine.profileSourced).
 * One this app named also says so in `profileApart`, set with `profile` at the same time; an
 * older app sets `profile` alone, also over a space named so before (keeping `profileApart`), so
 * the times tell them apart too. Null: it names none, or one whose key was stored apart.
 */
export declare function oldProfileName(
  p: Stamped & {
    fields: {
      profile?: string | null;
      profileApart?: string | null;
    };
  },
): string | null;
/** A payload in its stamped form; writes and merges always produce it. */
export declare function normalize<P extends Payload>(p: P): P;
/**
 * Two versions of a text both changed from `base`, merged line by line like git (node-diff3):
 * each side's edits are kept; where both changed the same lines, both versions are, the older
 * first.
 */
export declare function mergeText(older: string, base: string, newer: string): string;
/**
 * What typing `text` over `was` makes of `stored`, which has what was typed before and may have
 * more: lines that came in since, not shown in the field. They stay, below or above a line that's
 * being typed too; only a line both sides changed is there in both versions, once.
 */
export declare function mergeTyped(stored: string, was: string, text: string): string;
/** Merges two versions of an entry (a checklist line, an attachment), property by property. */
export declare const mergeEntry: <S extends Stamped>(a: S, b: S) => S;
/** The newest HLC timestamp in a payload. */
export declare function maxT(p: Payload): string;
/**
 * Merges two versions of a record field by field. Commutative, associative and idempotent, so
 * devices converge in any order. `base` is the version both started from (for `text` fields).
 */
export declare function mergePayloads<P extends Payload>(a: P, b: P, base?: Payload | null): P;
/**
 * After merging two versions of a repeating task (`merged`, from `a` and `b`): if one had moved on
 * further (a larger `occurrence`) but the other's values won, because a device that was behind
 * moved on from an earlier occurrence later, they're set back to those of the one further on,
 * stamped newer (`clock`, editClock), so the task doesn't go back to an occurrence already done.
 * A fresh write rather than a merge rule, so clients that merge these fields last-write-wins (all
 * older ones) end up with the same values: a merge rule they don't know would have
 * the two kinds of client push their results back and forth. Equal counts change nothing.
 */
export declare function keepMovedOn<P extends Payload>(
  merged: P,
  a: P,
  b: P,
  clock: () => (previous: string) => string,
): P;
/**
 * Sets values of a record with fresh timestamps from `next` (given the value's previous time,
 * '' if it had none); unchanged values are skipped. `entries` values (checklist, ...) are set as
 * they are: their entries carry the timestamps (setEntry). `undefined` removes a value, only
 * right for one that was never set elsewhere (see FIELD_DEFAULTS).
 */
export declare const setFields: <P extends FieldPayload>(
  p: P,
  changes: Record<string, unknown>,
  next: (previous: string) => string,
) => P;
/** `setFields` for an entry (a checklist line, an attachment, a day's check-ins). */
export declare const setEntry: <S extends Stamped>(
  e: S,
  changes: Record<string, unknown>,
  next: (previous: string) => string,
) => S;
/**
 * What a record keeps of its last synced version: only what three-way merges read (its `text`
 * fields), not a second copy of the whole record, and as `t` the newest time in it, which any
 * change made here since is newer than (what a move's merge tells local changes by: repo/moved.ts).
 */
export declare function mergeBase(p: Payload): Payload;
export declare function payloadsEqual(a: Payload, b: Payload): boolean;
export {};
