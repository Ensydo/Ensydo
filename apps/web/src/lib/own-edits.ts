import {
  deviceOf,
  mobileDevice,
  ownEditsFrom,
  OWN_EDIT_LIVE_MS,
  type OwnChange,
  type OwnEdit,
  type Received,
  type View,
} from '@ensydo/kernel';
import type { ActivityCard, DeviceIcon } from './activity-card.svelte';
import { deviceLabel } from './devices';
import { describe, type Describe } from './history';
import { m } from './i18n';
import { inParts } from './in-parts';
import { plainTitle } from './links';

/**
 * Edits the user just made on another of their devices (core's own-edits.ts, task UP20BhiJ): a
 * card on this one while the app is in view (ActivityCard), saying which device and what changed,
 * old → new. In the app only, never a system notification; a setting in Notifications turns it
 * off. Edits a few seconds apart (while the card shows) fold into one card.
 */

/** A record whose task the view doesn't have yet waits this long, then it's dropped */
const WAIT_MS = 60_000;
/** Tasks a card names, one per line; more are counted in its title */
export const OWN_LINES = 3;

/** When the app opened here (its engine started): edits from before are catch-up, not told */
let opened = Date.now();

/** The app opened here (app.svelte.ts `start`, after a login or unlock too). */
export function ownOpened(now = Date.now()) {
  opened = now;
}

/** Records from syncs, not looked at yet */
let queue: { r: Received; since: number }[] = [];

/** From the engine's onReceived (activity.ts `received`): tasks and comments. */
export function queueOwn(records: Received[], now = Date.now()) {
  for (const r of records)
    if (r.after.type === 'item' || r.after.type === 'comment') queue.push({ r, since: now });
}

/** The last `drainOwn`, done or not */
let draining: Promise<unknown> = Promise.resolve();

const taskOf = (r: Received) => (r.after.type === 'comment' ? r.after.fields.item : r.id);

/**
 * With the view after a change: the edits of the user's other devices in what came in (this
 * device: `here`). Records the view doesn't have yet wait for a later one.
 */
export async function drainOwn(view: View, here: string, now = Date.now()): Promise<OwnEdit[]> {
  if (!queue.length) return [];
  const ready: Received[] = [];
  queue = queue.filter((q) => {
    if (!view.tasks.has(taskOf(q.r))) return now - q.since < WAIT_MS;
    ready.push(q.r);
    return false;
  });
  if (!ready.length || !view.devices.size) return [];
  const since = opened;
  // One after the other: a later edit of a task folds into an earlier one, in that order.
  const edits = draining.then(() =>
    inParts(ready, (part) => ownEditsFrom(part, view.devices, here, now, OWN_EDIT_LIVE_MS, since)),
  );
  draining = edits.catch(() => {});
  return edits;
}

/** "Your phone", "Firefox on Windows", "Command line": generic, by kind */
export function deviceName(ua: string | undefined): string {
  if (!ua) return m.own_device_other();
  const d = deviceOf(ua);
  if (d.kind === 'app') return m.own_device_phone();
  return deviceLabel(ua);
}

export function deviceIcon(ua: string | undefined): DeviceIcon {
  if (!ua) return 'computer';
  const d = deviceOf(ua);
  if (d.kind === 'cli') return 'terminal';
  return mobileDevice(d) ? 'phone' : 'computer';
}

/** One change, short: "Tue → Fri", "Priority changed: None → High", "Completed" */
export function changeText(c: OwnChange, d: Describe, listId: string): string {
  const { action, detail } = describe(
    { key: '', at: 0, by: null, list: listId, item: '', ...c },
    d,
  );
  // A date says what it is by itself.
  if (c.field === 'start' && detail) return detail;
  return detail ? `${action}: ${detail}` : action;
}

/** The card for these (folded) edits: the device, then a line per task. */
export function ownCard(
  edits: OwnEdit[],
  view: View,
  d: Describe,
): Omit<ActivityCard, 'key'> & { lines: { subject: string; detail: string }[] } {
  const last = edits.reduce((a, b) => (b.at > a.at ? b : a));
  const ua = view.devices.get(last.device);
  const device = deviceName(ua);
  const lines = edits.slice(0, OWN_LINES).map((e) => ({
    subject: m.activity_quoted({
      text: plainTitle(view.tasks.get(e.itemId)?.title ?? '') || m.untitled(),
    }),
    detail: e.changes.map((c) => changeText(c, d, e.listId)).join(' · '),
  }));
  const ids = edits.map((e) => e.itemId);
  const first = edits[0]!;
  const oneList = edits.every((e) => e.listId === first.listId);
  return {
    by: null,
    device: deviceIcon(ua),
    title: edits.length === 1 ? device : m.own_title_many({ device, count: edits.length }),
    body: lines.map((l) => `${l.subject} ${l.detail}`).join(' · '),
    lines,
    to:
      edits.length === 1 || !oneList
        ? { listId: first.listId, taskId: first.itemId }
        : { listId: first.listId, taskId: ids[0]!, others: ids.slice(1) },
  };
}

/** What telemetry may know of a card (never task content): counts, field names, kind, delay. */
export function ownTelemetry(edits: OwnEdit[], view: View, now = Date.now()) {
  const fields = new Set(edits.flatMap((e) => e.changes.map((c) => c.field ?? c.kind)));
  const last = edits.reduce((a, b) => (b.at > a.at ? b : a));
  const ua = view.devices.get(last.device);
  return {
    tasks: edits.length,
    changes: edits.reduce((n, e) => n + e.changes.length, 0),
    fields: [...fields].sort().join(','),
    device: ua ? deviceOf(ua).kind : 'unknown',
    delay_ms: Math.max(0, now - last.at),
  };
}

export const _resetOwn = (openedAt = 0) => {
  queue = [];
  opened = openedAt;
};
