import {
  NUDGE_ITEM,
  nudgeSetting,
  overdueOn,
  type LocalRecord,
  type Overdue,
  type ReminderPush,
} from '@ensydo/kernel';
import { localDate } from './dates';
import { m } from './i18n';
import { plainTitle } from './links';

// Loaded when a nudge is due, not at the app's start (tab-reminders.ts imports it then).

/** Task titles named in the nudge's text; the rest are "+N more" */
export const NUDGE_TITLES = 4;

/**
 * The overdue nudge's notification (core's nudge.ts): "3 overdue, 1 routine behind", then the
 * tasks' titles on one line and a line per routine ("Water the plants: due 4 days ago").
 * Null when nothing is overdue.
 */
export function nudgeText(o: Overdue): { title: string; body: string } | null {
  const tasks = o.tasks.length ? m.nudge_tasks({ count: o.tasks.length }) : '';
  const routines = o.routines.length ? m.nudge_routines({ count: o.routines.length }) : '';
  if (!tasks && !routines) return null;
  const title = tasks && routines ? m.nudge_join({ tasks, routines }) : tasks || routines;
  const lines: string[] = [];
  if (o.tasks.length) {
    const names = o.tasks
      .slice(0, NUDGE_TITLES)
      .map((t) => plainTitle(t.title) || m.notif_untitled());
    const more = o.tasks.length - names.length;
    lines.push([...names, ...(more > 0 ? [m.nudge_more({ count: more })] : [])].join(' · '));
  }
  for (const r of o.routines) {
    const name = r.name || m.notif_untitled();
    lines.push(
      r.why === 'due'
        ? m.nudge_routine_due({ name, count: r.days })
        : m.nudge_routine_missed({ name, count: r.days }),
    );
  }
  return { title, body: lines.join('\n') };
}

/**
 * The overdue nudge as a browser notification: what's overdue now (the local records, as they
 * are when it fires, not as the schedule was made). Null when nothing is any more, or the nudge
 * was turned off since. A tap opens Today, where the overdue ones are on top.
 */
export function nudgeNotification(
  msg: ReminderPush,
  records: Iterable<LocalRecord>,
  /** The lists this user only watches (core's watchedLists): left out (6p0xZrPZ) */
  watched?: ReadonlySet<string>,
): { title: string; options: NotificationOptions } | null {
  const all = [...records];
  if (nudgeSetting(all).days === 'off') return null;
  const text = nudgeText(overdueOn(all, localDate(), undefined, watched));
  if (!text) return null;
  return {
    title: text.title,
    options: {
      tag: NUDGE_ITEM,
      data: msg,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      timestamp: Date.parse(msg.fireAt),
      body: text.body,
    } as NotificationOptions,
  };
}
