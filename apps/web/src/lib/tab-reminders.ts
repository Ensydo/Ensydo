import {
  remindersSeen,
  resolveHabits,
  scheduledReminders,
  type EventReminder,
  type LocalRecord,
  type ReminderPush,
} from '@ensydo/kernel';
import { feedback } from './feedback.svelte';
import { weekStartsOn } from './format.svelte';
import {
  claimReminder,
  eventFor,
  eventNotification,
  isEvent,
  isNudge,
  joinRoutines,
  listName,
  reminderNotification,
  streakContext,
} from './reminder-notification';
import { sameReminderTimes } from './reminder-records';
import type { DexieStorage } from './storage';
import { showNotification } from './tab-notify';

/**
 * Reminders from an open tab (the web app; the Android app has its own, native ones). Web Push
 * from the server is the main way, but it doesn't always work: Brave has it off by default, a
 * subscription can die without anyone noticing, notifications may be off on this device. While a
 * tab is open, it fires reminders itself, as system notifications if allowed, else as a note in
 * the app. Each is shown once per device: whichever is first, the push or a tab, claims it
 * (reminder-notification.ts). One tapped or swiped away on another device (reminderSeen records)
 * isn't shown, and goes away if it's on screen here.
 */

/** How often a tab looks for due reminders (timers in hidden tabs run about once a minute) */
const TICK_MS = 15_000;
/** Late ones still show, like the server's (it drops those over an hour late) */
const LATE_MS = 60 * 60 * 1000;
/** The same records are worked out again after this (what's upcoming moves on with time) */
const RECHECK_MS = 60_000;

export class TabReminders {
  private schedule: { itemId: string; spaceId: string; at: number; fireAt: string }[] = [];
  private records = new Map<string, LocalRecord>();
  /** What `records` was made from */
  private shown: LocalRecord[] | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly since = Date.now() - LATE_MS;
  /** The records the schedule was last worked out from, and when */
  private last: { records: LocalRecord[]; at: number } | null = null;
  /** This device's external calendar event reminders (core's event-reminders.ts) */
  private events: readonly EventReminder[] = [];
  /** The lists this user only watches (core's watchedLists): no nudge for them (6p0xZrPZ) */
  private watched: ReadonlySet<string> = new Set();

  constructor(
    private readonly storage: DexieStorage,
    private readonly userId: string,
    /** Opens a task (a tap on the note); the overdue nudge's ID (NUDGE_ITEM) opens Today */
    private readonly open: (taskId: string, listId: string) => void,
  ) {}

  /**
   * The local data changed (or a sync brought something): the next fire times, from all records
   * or only those reminders concern (the view's reminderRecords).
   */
  update(records: LocalRecord[], now = Date.now(), watched?: ReadonlySet<string>) {
    const watchedChanged =
      !!watched && [...watched].sort().join() !== [...this.watched].sort().join();
    if (watched) this.watched = watched;
    // (What a reminder says is read from these when it fires.)
    if (records !== this.shown) {
      this.shown = records;
      this.records = new Map(records.map((r) => [r.id, r]));
    }
    // The same ones again (the view's reminderRecords stay while none of them changes), or only a
    // title or description changed: the schedule is still up to date.
    if (
      this.last &&
      now - this.last.at < RECHECK_MS &&
      !watchedChanged &&
      sameReminderTimes(this.last.records, records)
    )
      return;
    this.last = { records, at: now };
    const seen = remindersSeen(records);
    this.schedule = scheduledReminders(
      records,
      Math.max(this.since, now - LATE_MS),
      undefined,
      weekStartsOn(),
      this.events,
      this.watched,
    )
      .map((r) => ({
        itemId: r.item_id,
        spaceId: r.space_id,
        at: Date.parse(r.fire_at),
        fireAt: r.fire_at,
      }))
      .filter((r) => r.at > (seen.get(r.itemId) ?? -1));
    this.start();
    void this.closeSeen(seen);
  }

  /** This device's event reminders, worked out anew (Calendars): the schedule takes them in. */
  setEvents(events: readonly EventReminder[], now = Date.now()) {
    this.events = events;
    const records = this.shown;
    this.last = null;
    if (records) this.update(records, now);
  }

  /** Takes reminders on screen away that were seen on another device. */
  private async closeSeen(seen: Map<string, number>) {
    if (!seen.size || typeof navigator === 'undefined') return;
    const reg = await navigator.serviceWorker?.getRegistration();
    for (const n of (await reg?.getNotifications()) ?? []) {
      const msg = n.data as ReminderPush | null;
      if (msg?.type === 'reminder' && (seen.get(msg.itemId) ?? -1) >= Date.parse(msg.fireAt))
        n.close();
    }
  }

  start() {
    if (this.timer || typeof window === 'undefined') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    document.addEventListener('visibilitychange', this.onVisible);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    document.removeEventListener('visibilitychange', this.onVisible);
  }

  private onVisible = () => {
    if (document.visibilityState === 'visible') void this.tick();
  };

  /** Shows what's due and not shown on this device yet. */
  async tick(now = Date.now()) {
    const due = this.schedule.filter((r) => r.at <= now && r.at > now - LATE_MS);
    if (!due.length) return;
    this.schedule = this.schedule.filter((r) => !due.includes(r));
    for (const r of due) {
      const msg: ReminderPush = {
        type: 'reminder',
        userId: this.userId,
        spaceId: r.spaceId,
        itemId: r.itemId,
        fireAt: r.fireAt,
      };
      if (isEvent(msg)) {
        // An external calendar's event (Rv6Ratd8): its title and time from this device's copy
        const shown = eventNotification(msg, eventFor(this.events, msg));
        if (!(await claimReminder(this.storage, r.itemId, r.fireAt))) continue;
        if (!(await this.notify(shown)))
          feedback.note(`${shown.title}: ${shown.options.body}`, undefined, 60_000);
        continue;
      }
      if (isNudge(msg)) {
        // The daily overdue nudge: what's overdue now (these records are all it needs).
        const { nudgeNotification } = await import('./nudge-text');
        const shown = nudgeNotification(msg, this.records.values(), this.watched);
        if (!shown || !(await claimReminder(this.storage, r.itemId, r.fireAt))) continue;
        if (!(await this.notify(shown)))
          feedback.note(`${shown.title}: ${shown.options.body}`, undefined, 60_000);
        continue;
      }
      const payload = this.records.get(r.itemId)?.payload;
      // One that keeps asking, several times since this tab last looked: only the newest shows.
      if (
        payload?.type === 'item' &&
        payload.fields.askEvery &&
        due.some((o) => o.itemId === r.itemId && o.at > r.at)
      ) {
        await claimReminder(this.storage, r.itemId, r.fireAt);
        continue;
      }
      const habit =
        payload?.type === 'habit'
          ? resolveHabits(this.records.values(), this.userId).get(r.itemId)
          : null;
      const list =
        payload?.type === 'item'
          ? await listName(
              this.storage,
              r.spaceId,
              (this.records.get(r.spaceId) ?? (await this.storage.get(r.spaceId)))?.payload,
            )
          : null;
      const streak = habit ? streakContext(this.records.values(), weekStartsOn()) : undefined;
      const shown = reminderNotification(msg, payload, habit, list, streak);
      if (!shown || !(await claimReminder(this.storage, r.itemId, r.fireAt))) continue;
      if (!(await this.notify(shown)))
        feedback.note(
          shown.options.body ? `${shown.title}: ${shown.options.body}` : shown.title,
          { listId: r.spaceId, taskId: r.itemId },
          60_000,
        );
    }
  }

  /**
   * A system notification, if this device allows them; false if it can't show one. A routine
   * joins the others of its minute on screen (joinRoutines).
   */
  private async notify(shown: { title: string; options: NotificationOptions }): Promise<boolean> {
    const reg =
      typeof navigator === 'undefined'
        ? undefined
        : await navigator.serviceWorker?.getRegistration().catch(() => undefined);
    if (reg) {
      const joined = joinRoutines(shown, await reg.getNotifications().catch(() => []));
      for (const n of joined.close) n.close();
      shown = joined.shown;
    }
    return showNotification(shown.title, shown.options, (msg) =>
      msg.itemId ? this.open(msg.itemId, msg.spaceId) : window.focus(),
    );
  }
}
