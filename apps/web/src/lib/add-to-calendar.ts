/**
 * "Add to calendar" (Rv6Ratd8): a task or an event as an .ics file handed to the user's calendar
 * app, a one-off copy that works with every calendar (Proton too): the share sheet on phones (the
 * Android app, or a browser that shares such files), a download elsewhere (calendar apps import
 * it, a phone's browser opens it in one). Loaded on first use: core's calendar code brings ical.js.
 */
import type { IcsEvent } from '@ensydo/kernel/calendar';
import { isNative } from './native/platform';
import type { Task } from './tasks';

/** A file name from a title: what's safe on every system, or "event" */
export function icsName(title: string): string {
  const base = title
    .normalize('NFKC')
    // eslint-disable-next-line no-control-regex -- control characters are what it removes
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim();
  return `${base || 'event'}.ics`;
}

/** A timed task without a length goes in as half an hour */
export const TASK_MINUTES = 30;

/** A dated task as an event: its start (date and time), its length; null without a date. */
export function taskEvent(
  task: Pick<Task, 'id' | 'title' | 'start' | 'duration'> & { body?: string | null },
  plainTitle: (s: string) => string = (s) => s,
): IcsEvent | null {
  const due = task.start;
  if (!due) return null;
  const title = plainTitle(task.title).trim();
  const description = task.body?.trim() || null;
  const uid = `${task.id}@ensydo`;
  if (!due.time) {
    const days = Math.max(1, Math.ceil((task.duration ?? 0) / (24 * 60)));
    const [y, m, d] = due.date.split('-').map(Number);
    const end = new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
    return { uid, title, allDay: true, start: due.date, end, description };
  }
  const start = new Date(`${due.date}T${due.time}`).getTime();
  const minutes = task.duration && task.duration > 0 ? task.duration : TASK_MINUTES;
  return { uid, title, allDay: false, start, end: start + minutes * 60_000, description };
}

/** Hands the event to a calendar app: shared on phones where files can be, else downloaded. */
export async function addToCalendar(event: IcsEvent, phone: boolean): Promise<void> {
  const [{ toIcs }, files] = await Promise.all([
    import('@ensydo/kernel/calendar'),
    import('./attachments'),
  ]);
  const name = icsName(event.title);
  const blob = new Blob([toIcs([event])], { type: 'text/calendar' });
  if (phone && canShareIcs(files.canShareFiles, name)) {
    try {
      return await files.shareFile(blob, name);
    } catch (err) {
      // Closed by the user: done. Refused (Safari wants the tap itself, and the code loaded
      // first): a download instead.
      if ((err as Error)?.name === 'AbortError') return;
    }
  }
  return files.download(blob, name);
}

/** The Android app shares any file; a browser only the types it lists (Chrome: not .ics) */
function canShareIcs(canShareFiles: () => boolean, name: string): boolean {
  if (!canShareFiles()) return false;
  if (isNative) return true;
  if (typeof navigator === 'undefined' || !navigator.canShare) return true;
  try {
    return navigator.canShare({ files: [new File([''], name, { type: 'text/calendar' })] });
  } catch {
    return false;
  }
}
