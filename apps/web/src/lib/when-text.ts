import { parseWhenText, type Due, type Repeat } from '@ensydo/kernel';
import { getLocale } from './i18n';

/** What a date typed into the When menu sets */
export interface TypedWhen {
  start: Due | null;
  /** "tonight": today's This Evening part */
  evening: boolean;
  repeat: Repeat | null;
  /** "{fri}": the deadline */
  deadline: Due | null;
  /** "someday" / "irgendwann": no start, put off */
  someday: boolean;
}

const SOMEDAY = ['someday', 'irgendwann'];

/**
 * Reads what's typed into the When menu's field with quick add's parser: "fri 3pm", "tonight",
 * "every monday", "tomorrow {next fri}", "morgen 9 Uhr", and "someday" (a start of it, from 3
 * letters). Null while it isn't all date: "fri 3pm please" sets nothing, rather than half.
 */
export function readWhen(text: string, now = new Date(), locale = getLocale()): TypedWhen | null {
  const typed = text.trim().replace(/\s+/g, ' ');
  if (!typed) return null;
  const lower = typed.toLowerCase();
  if (lower.length >= 3 && SOMEDAY.some((w) => w.startsWith(lower)))
    return { start: null, evening: false, repeat: null, deadline: null, someday: true };
  const q = parseWhenText(typed, now, locale);
  if (!q || (!q.when && !q.deadline)) return null;
  return {
    start: q.when,
    evening: q.evening,
    repeat: q.repeat,
    deadline: q.deadline,
    someday: false,
  };
}
