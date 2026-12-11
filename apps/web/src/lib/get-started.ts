import { deviceOf } from '@ensydo/core';

/**
 * The Get started checklist (https://app.ensydo.com/t/B4Wph02B; reworked as
 * a calmer first start, https://app.ensydo.com/t/NDThBpTl): every first-run offer in
 * one place that outlives the first task. Steps tick themselves once what they ask for is there
 * (`doneNow`), are kept as done once seen so (synced setting `started`), and a skipped one stays
 * in the list. The order (https://app.ensydo.com/t/7PC9CFC9):
 * the tour first, then the phone, reminders (and a date for them to remind of), the extension,
 * backups and import last. In local mode on a server that sells sync, "Other devices" asks after
 * the date whether the tasks should sync (gFiOFrVt). The state lives in get-started.svelte.ts.
 */
export const STEP_IDS = [
  'task',
  'showcase',
  'phone',
  'reminders',
  'date',
  'devices',
  'extension',
  'backup',
  'import',
] as const;
export type StepId = (typeof STEP_IDS)[number];

/** What this device is */
export interface StartEnv {
  /** Local mode: no account, no server */
  local: boolean;
  /** The Android app */
  native: boolean;
  /** The desktop app (it backs up by itself like the Android app) */
  desktop?: boolean;
  /** The browser extension's own pages */
  extension: boolean;
  /** A browser on Android (the APK is for it), on an iPhone or iPad, or neither */
  mobile: 'android' | 'ios' | null;
  /** Notifications can be turned on here at all */
  notifications: boolean;
  /** The sync flow's ways in show here (local mode) */
  sync?: boolean;
}

/** The steps that apply on this device, in order */
export function stepsFor(env: StartEnv): StepId[] {
  return STEP_IDS.filter((id) => {
    if (id === 'phone') return !env.local && !env.native;
    // Local mode can't know of a second device: it asks. (gFiOFrVt)
    if (id === 'devices') return env.local && !!env.sync;
    // Only a desktop browser can take the extension; it needs an account (it syncs): in local
    // mode it says so, with Start syncing.
    if (id === 'extension') return (!env.local || !!env.sync) && !env.native && !env.mobile;
    // Only the apps back up by themselves; the web just downloads one when asked.
    if (id === 'backup') return env.local && (env.native || !!env.desktop);
    if (id === 'reminders') return env.notifications;
    return true;
  });
}

/** What the account and this device have now */
export interface StartFacts {
  /** Any task exists */
  tasks: boolean;
  /** Any task has a start date */
  dated: boolean;
  /** A showcase was added (synced `showcases`) */
  showcase: boolean;
  /** The coarse names of the user's devices (device records, own-edits) */
  devices: Iterable<string>;
  /** This web app runs from the phone's home screen (an installed PWA on a phone) */
  homeScreen: boolean;
  notifications: boolean;
  backups: boolean;
  imported: boolean;
}

/** Whether what `id` asks for is there now */
export function doneNow(id: StepId, f: StartFacts, env: StartEnv): boolean {
  switch (id) {
    case 'task':
      return f.tasks;
    case 'date':
      return f.dated;
    case 'showcase':
      return f.showcase;
    case 'phone':
      return (
        env.native ||
        (env.mobile !== null && f.homeScreen) ||
        [...f.devices].some((ua) => deviceOf(ua).kind === 'app')
      );
    case 'extension':
      return env.extension || [...f.devices].some((ua) => deviceOf(ua).kind === 'extension');
    case 'reminders':
      return f.notifications;
    case 'backup':
      return f.backups;
    case 'import':
      return f.imported;
    case 'devices':
      // Ticked off by its answer only (getStarted.mark): sync leaves local mode anyway.
      return false;
  }
}

export interface Started {
  done: Record<string, string>;
  skipped: Record<string, string>;
  hidden: string | null;
}

export type StepState = 'done' | 'skipped' | 'open';

/** Each step of this device with where it stands: done (once, for good), skipped, or open */
export function stepStates(
  ids: StepId[],
  started: Started,
  now: (id: StepId) => boolean,
): { id: StepId; state: StepState }[] {
  return ids.map((id) => ({
    id,
    state: started.done[id] || now(id) ? 'done' : started.skipped[id] ? 'skipped' : 'open',
  }));
}

/**
 * The steps to show: the ones that were done by themselves before the first task (notifications
 * already allowed, say) are left out, so the count is of what was done here. The first task
 * always counts; the steps start with it.
 */
export function shownSteps(
  states: { id: StepId; state: StepState }[],
  started: Started,
): { id: StepId; state: StepState }[] {
  const first = started.done.task;
  return states.filter(
    (s) =>
      s.id === 'task' ||
      s.state !== 'done' ||
      !started.done[s.id] ||
      (first !== undefined && started.done[s.id]! > first),
  );
}

/**
 * How many steps are ticked off: done ones and skipped ones (skipping a step checks it off, https://app.ensydo.com/t/sxUbcBqy)
 */
export function checkedCount(states: { state: StepState }[]): number {
  return states.filter((s) => s.state !== 'open').length;
}

/** Später on backups brings their card back once this many more tasks were made */
export const BACKUP_LATER_TASKS = 3;
/** The safety net: open backups come first, once, after this long… */
export const BACKUP_NET_MS = 14 * 24 * 60 * 60 * 1000;
/** …or this many tasks */
export const BACKUP_NET_TASKS = 30;

/** Where the backup step's card stands (local mode, this device) */
export interface BackupCue {
  /** Tasks made so far */
  tasks: number;
  /** Tasks made when Später was tapped, if it was */
  laterAt: number | null;
  /** Since when this device runs in local mode (ms) */
  since: number | null;
  /** The safety net was shown already */
  netShown: boolean;
}

/** Später holds the backup card back until a few more tasks were made */
export function backupHeld(c: BackupCue): boolean {
  return c.laterAt !== null && c.tasks < c.laterAt + BACKUP_LATER_TASKS;
}

/** The safety net is due: backups still open after two weeks or 30 tasks, and not shown yet */
export function backupNetDue(c: BackupCue, now = Date.now()): boolean {
  if (c.netShown) return false;
  return c.tasks >= BACKUP_NET_TASKS || (c.since !== null && now - c.since >= BACKUP_NET_MS);
}

/** "Other devices" becomes the card after this many own tasks (gFiOFrVt)… */
export const DEVICES_TASKS = 10;

/** Where the "Other devices" step's card stands (local mode, this device) */
export interface DevicesCue {
  /** Own tasks made so far (the tour's left out) */
  tasks: number;
  /** Since when this device runs in local mode (ms; null: from before that was written down) */
  since: number | null;
  /** This start of the app began before local mode did: it's the first session */
  firstSession: boolean;
}

/** A day number in the device's time zone */
const localDay = (ms: number) => {
  const d = new Date(ms);
  return Math.floor((ms - d.getTimezoneOffset() * 60_000) / 86_400_000);
};

/**
 * "Other devices" may be the card: never in the first session (one kept open ends at midnight),
 * then from the second day the app is used or after 10 own tasks, whichever comes first (the
 * mockup).
 */
export function devicesDue(c: DevicesCue, now = Date.now()): boolean {
  if (c.since === null) return true;
  const nextDay = localDay(now) > localDay(c.since);
  // A tab left open over night: the first session ends with its day.
  if (c.firstSession) return nextDay;
  return nextDay || c.tasks >= DEVICES_TASKS;
}

/**
 * The step the card shows: the backups when the safety net is due, else the first open one,
 * without backups while Später holds them back, and without "Other devices" (nor local mode's
 * extension, which offers sync too) until it's due.
 * Backups wait for "Other devices" while it's open: its answer decides them (sync is an
 * off-device copy; "Just this device" leads to them). Null: no card (the row only).
 */
export function cardStep(
  open: StepId[],
  backup: BackupCue | null,
  now = Date.now(),
  devices: DevicesCue | null = null,
): StepId | null {
  if (backup && open.includes('backup') && backupNetDue(backup, now)) return 'backup';
  const asking = open.includes('devices');
  const due = !devices || devicesDue(devices, now);
  return (
    open.find((id) => {
      if (id === 'devices') return due;
      if (id === 'backup') return !asking && (!backup || !backupHeld(backup));
      // Local mode's extension offers sync too: no earlier than the question about devices.
      if (id === 'extension') return !asking || due;
      return true;
    }) ?? null
  );
}
