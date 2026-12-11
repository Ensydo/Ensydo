// Only the languages the app speaks: the whole package has all of chrono's locales.
import * as de from 'chrono-node/de';
import * as en from 'chrono-node/en';
import { addDays, localDate } from './dates';
import { monthEnd, withLast } from './repeat';
import type { Due, Repeat } from './schema';

export interface QuickAdd {
  /** The title without the date words */
  title: string;
  /**
   * The title the task gets: as typed, without the marks (#tag, !high, ~list, {deadline}) and
   * without the words read as its date or repeat when they stand at its start or end ("Call mom
   * tomorrow 3pm" is "Call mom"; GbZf9sCr: "Send invoice yesterday"
   * next to a Today chip read wrong a day later). In the middle they stay, as they're often part
   * of a name ("Black Friday deals", "Write the Sunday newsletter"); so do words clicked to keep
   * them, and what's typed when nothing else would be left (see `withoutDates`).
   */
  text: string;
  when: Due | null;
  /** The words that were read as the date, e.g. "friday 3pm" */
  match: string | null;
  repeat: Repeat | null;
  /** "tonight", "this evening", "heute Abend": today's "This Evening" part, without a time */
  evening: boolean;
  /** From "#tag" words, without the "#" */
  tags: string[];
  /** From "!high", "!medium", "!low" (German "!hoch", "!mittel", "!niedrig") or "!1"–"!3"; 0 without */
  priority: number;
  /** From "~Work": the list (by the start of its name) the task goes to; null without */
  listId: string | null;
  /** From "{fri}", "{next friday}", "{24.12.}": the deadline; null without */
  deadline: Due | null;
}

/** A marked part of what's typed: [start, end), and 'deadline' for a "{…}" deadline. */
export type Span = [start: number, end: number, kind?: 'deadline'];

/** The lists "~name" can name, in the sidebar's order */
export interface ListName {
  id: string;
  name: string;
}

/**
 * How dates are read. Both English and German words are read whatever the app's language is
 * (people type in either); `language` only says which reading wins a tie.
 */
export interface ReadingOptions {
  /** The app's language: 'en', 'de' */
  language?: string;
  /** "10/12" is 10 December (most of the world), not October 12 (the US). Default: all but 'en'. */
  dayFirst?: boolean;
  /**
   * Nothing shows what was read, so it can't be put right (a subtask's line, pasted lists, the
   * Android app's queue): forms that are often not a date stay text.
   */
  silent?: boolean;
  /** The text is all date (the When menu's field, `--start`): in German, short day names in any case. */
  allDate?: boolean;
}
/** A language alone ('de'), or the options */
export type Reading = string | ReadingOptions;

const readingOf = (r: Reading): Required<ReadingOptions> => {
  const o = typeof r === 'string' ? { language: r } : r;
  const language = o.language ?? 'en';
  return {
    language,
    dayFirst: o.dayFirst ?? language !== 'en',
    silent: o.silent ?? false,
    allDate: o.allDate ?? false,
  };
};

const PRIORITIES: Record<string, number> = {
  high: 3,
  hoch: 3,
  medium: 2,
  med: 2,
  mittel: 2,
  low: 1,
  niedrig: 1,
  // As the keys 1–3 on an open task: 1 low, 3 high
  '1': 1,
  '2': 2,
  '3': 3,
};

/**
 * "#tag" (letters, digits, - _ /) after a space or at the start; "!high" and friends. Digits
 * alone are a number ("Issue #123"), not a tag.
 */
const TAG = /(^|\s)#(?!\d+(?![\p{L}\p{N}_\-/]))([\p{L}\p{N}_\-/]+)/gu;
const PRIORITY = new RegExp(`(^|\\s)!(${Object.keys(PRIORITIES).join('|')})(?=\\s|$)`, 'giu');

/** Takes tags, the priority, "~list" and a "{…}" deadline out of the text. */
export function parseMarks(
  input: string,
  lists: ListName[] = [],
  ignore: string[] = [],
  now = new Date(),
  locale: Reading = 'en',
): {
  rest: string;
  tags: string[];
  priority: number;
  listId: string | null;
  deadline: Due | null;
  deadlineSpan: Span | null;
} {
  const { rest, tags, priority, listId, deadline, deadlineSpan } = marks(
    input,
    lists,
    ignored(input, ignore),
    now,
    locale,
  );
  return { rest, tags, priority, listId, deadline, deadlineSpan };
}

/**
 * A note's title as quick add reads it (1Gbh2nbZ):
 * only "#tags" and "~list" come out; dates, "!priority" and a "{fri}" deadline stay words of the
 * title, as a note has none of them.
 */
export function parseNoteMarks(
  input: string,
  lists: ListName[] = [],
  ignore: string[] = [],
): { rest: string; tags: string[]; listId: string | null } {
  const { rest, tags, listId } = marks(
    input,
    lists,
    ignored(input, ignore),
    new Date(),
    'en',
    true,
  );
  return { rest, tags, listId };
}

/**
 * The list "~…" at `at` names: the longest whole name that follows (names can have spaces),
 * else the first list whose name starts with the word that follows. Its length after the "~".
 */
function listAt(text: string, at: number, lists: ListName[]) {
  const after = text.slice(at).toLowerCase();
  let best: { id: string; length: number } | null = null;
  for (const l of lists) {
    const name = l.name.trim().toLowerCase();
    if (!name || !after.startsWith(name) || /\S/.test(after[name.length] ?? ' ')) continue;
    if (!best || name.length > best.length) best = { id: l.id, length: name.length };
  }
  if (best) return best;
  const word = after.match(/^\S+/)?.[0];
  if (!word) return null;
  const l = lists.find((l) => l.name.trim().toLowerCase().startsWith(word));
  return l ? { id: l.id, length: word.length } : null;
}

/**
 * Text with each character's place in what was typed (UTF-16 indices), so words found in what's
 * left after taking marks out can be shown where they were typed.
 */
interface Mapped {
  text: string;
  at: number[];
}

/** Replaces `text[start, end)` with `insert`, keeping track of where everything came from. */
function cut({ text, at }: Mapped, start: number, end: number, insert = ''): Mapped {
  return {
    text: text.slice(0, start) + insert + text.slice(end),
    at: [
      ...at.slice(0, start),
      ...insert.split('').map(() => at[start] ?? at.length),
      ...at.slice(end),
    ],
  };
}

/**
 * Where in what's typed the words are that the user chose to keep as text (clicked in quick add):
 * each phrase wherever it stands as whole words, any case. [start, end) pairs.
 */
function ignored(input: string, ignore: string[]): [number, number][] {
  const out: [number, number][] = [];
  const lower = input.toLowerCase();
  const inWord = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
  for (const phrase of ignore) {
    const p = phrase.trim().toLowerCase();
    if (!p) continue;
    for (let at = lower.indexOf(p); at >= 0; at = lower.indexOf(p, at + 1)) {
      const end = at + p.length;
      if (inWord(lower[at - 1]) && inWord(p[0])) continue;
      if (inWord(lower[end]) && inWord(p[p.length - 1])) continue;
      out.push([at, end]);
    }
  }
  return out;
}

const overlaps = (off: [number, number][], start: number, end: number) =>
  off.some(([s, e]) => s < end && start < e);

/** The text with the characters typed in `off` blanked out, so nothing is read from them. */
const masked = ({ text, at }: Mapped, off: [number, number][]) =>
  off.length
    ? text
        .split('')
        .map((c, i) => (overlaps(off, at[i]!, at[i]! + 1) ? '_' : c))
        .join('')
    : text;

function marks(
  input: string,
  lists: ListName[],
  off: [number, number][],
  now: Date,
  locale: Reading,
  /** A note's title: only "#tags" and "~list" come out (no deadline, no priority) */
  note = false,
): Mapped & {
  rest: string;
  tags: string[];
  priority: number;
  listId: string | null;
  listSpan: [number, number] | null;
  deadline: Due | null;
  deadlineSpan: Span | null;
} {
  const tags: string[] = [];
  let priority = 0;
  let m: Mapped = { text: input, at: Array.from({ length: input.length }, (_, i) => i) };
  // "{fri}": the first braces that hold a date and nothing else (the others stay text). First,
  // so a "#" or "~" inside them isn't read as a tag or a list.
  let deadline: Due | null = null;
  let deadlineSpan: Span | null = null;
  for (const found of note ? [] : m.text.matchAll(/\{([^{}\n]*)\}/g)) {
    const start = found.index;
    const end = start + found[0].length;
    if (overlaps(off, start, end)) continue;
    const d = parseDate(found[1]!, now, locale, true);
    if (!d?.when) continue;
    deadline = d.when;
    deadlineSpan = [start, end, 'deadline'];
    // Between two words it leaves a space: "call{fri}back" is "call back", not "callback"
    // (not before a comma or after a bracket: "rent{fri}, then", "(call{fri})").
    const before = m.text[start - 1] ?? ' ';
    const after = m.text[end] ?? ' ';
    const between =
      /\S/.test(before) &&
      /\S/.test(after) &&
      !/[.,;:!?)\]}»“”"']/.test(after) &&
      !/[([{«„“"']/.test(before);
    m = cut(m, start, end, between ? ' ' : '');
    break;
  }
  // "~Work": the first one that names a list (the others stay text).
  let listId: string | null = null;
  let listSpan: [number, number] | null = null;
  for (const found of lists.length ? m.text.matchAll(/(^|\s)~/g) : []) {
    const start = found.index + found[1]!.length;
    const named = listAt(m.text, start + 1, lists);
    if (!named) continue;
    const end = start + 1 + named.length;
    if (overlaps(off, m.at[start]!, m.at[end - 1]! + 1)) continue;
    listId = named.id;
    listSpan = [m.at[start]!, m.at[end - 1]! + 1];
    m = cut(m, start, end);
    break;
  }
  for (const [re, take] of [
    [
      TAG,
      (tag: string) => {
        if (!tags.some((t) => t.toLowerCase() === tag.toLowerCase())) tags.push(tag);
      },
    ],
    [
      PRIORITY,
      (word: string) => {
        priority = Math.max(priority, PRIORITIES[word.toLowerCase()]!);
      },
    ],
  ] as const) {
    if (note && re === PRIORITY) continue;
    const all = [...m.text.matchAll(re)];
    for (const found of all) take(found[2]!);
    // Cut from the end, so earlier places stay where they are; the space before a mark stays.
    for (const found of all.reverse()) {
      m = cut(m, found.index + found[1]!.length, found.index + found[0].length);
    }
  }
  return { ...m, rest: m.text, tags, priority, listId, listSpan, deadline, deadlineSpan };
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** Full names ("mondays" too) or short ones ("mon", "tues", "thurs") */
const DAY_NAME = `(?:(?:${WEEKDAYS.join('|')})s?|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)`;
const UNITS = { day: 'daily', week: 'weekly', month: 'monthly', year: 'yearly' } as const;
const WOCHENTAGE = [
  'sonntag',
  'montag',
  'dienstag',
  'mittwoch',
  'donnerstag',
  'freitag',
  'samstag',
];
/** Full names or the short ones ("Mo", "Di", ...) */
const TAG_NAME = `(?:(?:${WOCHENTAGE.join('|')})s?|mo|di|mi|do|fr|sa|so)`;
const EINHEITEN = { tage: 'daily', wochen: 'weekly', monate: 'monthly', jahre: 'yearly' } as const;

/**
 * Weekday numbers (0 = Sunday) named in a list like "monday and friday", "mon, wed" / "Montag und
 * Freitag", "Mo, Mi": a whole name (plural too) or the start of one ("tues").
 */
const dayList = (text: string, names: string[]) =>
  [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^a-zäöü]+/)
        .map((w) => {
          const d = names.indexOf(w.replace(/s$/, ''));
          return d >= 0 || w.length < 2 ? d : names.findIndex((n) => n.startsWith(w));
        })
        .filter((d) => d >= 0),
    ),
  ].sort();

/** English month names ("dec", "december") and their numbers */
const MONTH_EN =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
/** German month names ("Dez", "Dezember") */
const MONAT =
  'januar|jänner|jan|februar|feb|märz|mär|april|apr|mai|juni|jun|juli|jul|august|aug|september|sept?|oktober|okt|november|nov|dezember|dez';
const MONTH_STARTS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];
const MONAT_STARTS = [
  'jan',
  'feb',
  'mär',
  'apr',
  'mai',
  'jun',
  'jul',
  'aug',
  'sep',
  'okt',
  'nov',
  'dez',
];
/** 1–12 for a month's name in either language */
const monthOf = (name: string) => {
  const n = name.toLowerCase().replace('jänner', 'jan').replace('märz', 'mär');
  const en = MONTH_STARTS.findIndex((m) => n.startsWith(m));
  return (en >= 0 ? en : MONAT_STARTS.findIndex((m) => n.startsWith(m))) + 1;
};
/** "two", "zwei": up to twelve */
const NUMBER_WORDS: Record<string, number> = Object.fromEntries(
  [
    ['two', 'zwei'],
    ['three', 'drei'],
    ['four', 'vier'],
    ['five', 'fünf'],
    ['six', 'sechs'],
    ['seven', 'sieben'],
    ['eight', 'acht'],
    ['nine', 'neun'],
    ['ten', 'zehn'],
    ['eleven', 'elf'],
    ['twelve', 'zwölf'],
  ].flatMap(([e, d], i) => [
    [e, i + 2],
    [d, i + 2],
  ]),
);
const NUMBER_WORD = Object.keys(NUMBER_WORDS).join('|');
/** "zweite", "dritte", "vierte" (and their endings): every second, third, fourth */
const NTH: Record<string, number> = { zweite: 2, dritte: 3, vierte: 4 };
const UNIT_DE = {
  tag: 'daily',
  tage: 'daily',
  woche: 'weekly',
  wochen: 'weekly',
  monat: 'monthly',
  monate: 'monthly',
  jahr: 'yearly',
  jahre: 'yearly',
} as const;
/** "mondays", "montags", "weekdays", "werktags" as a rule: only at the title's end (or before a time) */
const PLURAL_DAYS: Record<string, number[]> = {
  ...Object.fromEntries(WEEKDAYS.map((d, i) => [`${d}s`, [i]])),
  ...Object.fromEntries(WOCHENTAGE.map((d, i) => [`${d}s`, [i]])),
  weekdays: [1, 2, 3, 4, 5],
  werktags: [1, 2, 3, 4, 5],
  wochentags: [1, 2, 3, 4, 5],
};
const AT_END = '(?=\\s*$|\\s+(?:at|um|ab|from)?\\s*\\d)';
/** The time a daily part of the day stands for: "every morning", "jeden Abend" */
const DAILY_PARTS: Record<string, string> = {
  morning: '09:00',
  afternoon: '14:00',
  evening: '18:00',
  night: '20:00',
  morgen: '09:00',
  vormittag: '10:00',
  mittag: '12:00',
  nachmittag: '14:00',
  abend: '18:00',
};

/**
 * The first day of a monthly rule on the `day`th, from today on (a short month: its last day, and
 * the rule keeps `day` to go back to).
 */
const onDayOfMonth =
  (day: number) =>
  (today: string, now: Date): { date: string; day?: number } | null => {
    if (day < 1 || day > 31) return null;
    for (let i = 0; i < 2; i++) {
      const first = new Date(now.getFullYear(), now.getMonth() + i, 1);
      const d = Math.min(day, Number(monthEnd(localDate(first)).slice(8)));
      const date = localDate(new Date(first.getFullYear(), first.getMonth(), d));
      if (date >= today) return { date, ...(d < day && { day }) };
    }
    return null;
  };
/** The first day of a yearly rule on a day and month, from today on */
const onDayOfYear =
  (day: number, month: number) =>
  (today: string, now: Date): { date: string } | null => {
    for (const y of [now.getFullYear(), now.getFullYear() + 1]) {
      const d = new Date(y, month - 1, day);
      if (d.getMonth() !== month - 1) return null;
      if (localDate(d) >= today) return { date: localDate(d) };
    }
    return null;
  };

/** A rule and, when its words say so, its first day and time */
interface Rule {
  repeat: Repeat;
  /** The rule's own first day ("every 15th", "every dec 24"): null when there's no such day */
  first?: (today: string, now: Date) => { date: string; day?: number } | null;
  /** A time the words give ("every morning") */
  time?: string;
}

/** "every day", "weekly", "every 2 weeks", "every weekday", "every monday and friday" */
function parseRepeat(text: string): (Rule & { rest: string; start: number; end: number }) | null {
  const rules: [RegExp, (m: RegExpMatchArray) => Repeat | Rule | null][] = [
    // Once a year on a date: "every dec 24", "every 24th of december", "jeden 24.12."
    [
      new RegExp(
        `\\b(?:every|each|(?:every|each) year on|yearly on|annually on) (${MONTH_EN})\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b`,
        'i',
      ),
      (m) => ({
        repeat: { freq: 'yearly', interval: 1 },
        first: onDayOfYear(Number(m[2]), monthOf(m[1]!)),
      }),
    ],
    [
      new RegExp(
        `\\b(?:every|each|(?:every|each) year on|yearly on|annually on) (?:the )?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTH_EN})\\b`,
        'i',
      ),
      (m) => ({
        repeat: { freq: 'yearly', interval: 1 },
        first: onDayOfYear(Number(m[1]), monthOf(m[2]!)),
      }),
    ],
    [
      new RegExp(`\\bjeden (\\d{1,2})\\.\\s?(?:(\\d{1,2})\\.(?!\\d)|(${MONAT})(?![a-zäöü]))`, 'i'),
      (m) => ({
        repeat: { freq: 'yearly', interval: 1 },
        first: onDayOfYear(Number(m[1]), m[2] ? Number(m[2]) : monthOf(m[3]!)),
      }),
    ],
    // Once a month on a day: "every 15th", "every month on the 15th", "jeden Monat am 1."; not
    // "every 2nd week" or "every 1st workday" (what follows must end it, as for a day of the month)
    [
      new RegExp(
        `\\b(?:every|each)(?: month(?: on)?)? (?:the )?(\\d{1,2})(?:st|nd|rd|th)\\b(?: of (?:the |every |each )?month\\b)?${DAY_ENDS}`,
        'i',
      ),
      (m) => ({ repeat: { freq: 'monthly', interval: 1 }, first: onDayOfMonth(Number(m[1])) }),
    ],
    [
      /\b(?:monthly|every month|each month) on the (\d{1,2})(?:st|nd|rd|th)?\b|\bon the (\d{1,2})(?:st|nd|rd|th)? of (?:every|each) month\b/i,
      (m) => ({
        repeat: { freq: 'monthly', interval: 1 },
        first: onDayOfMonth(Number(m[1] ?? m[2])),
      }),
    ],
    [
      /(?<![a-zäöü])(?:(?:jeden monat|monatlich) am (\d{1,2})\.(?!\d)|am (\d{1,2})\. (?:jedes|eines jeden) monats(?![a-zäöü])|jeden (\d{1,2})\.(?!\s?\d))/i,
      (m) => ({
        repeat: { freq: 'monthly', interval: 1 },
        first: onDayOfMonth(Number(m[1] ?? m[2] ?? m[3])),
      }),
    ],
    // Every other day or weekday, every few weeks: "every other week", "jeden zweiten Montag"
    [
      new RegExp(`\\bevery other (${DAY_NAME})\\b`, 'i'),
      (m) => ({ freq: 'weekly', interval: 2, days: dayList(m[1]!, WEEKDAYS) }),
    ],
    [
      /\bevery other (day|week|month|year)\b/i,
      (m) => ({ freq: UNITS[m[1]!.toLowerCase() as keyof typeof UNITS], interval: 2 }),
    ],
    [/\b(?:biweekly|fortnightly|every fortnight)\b/i, () => ({ freq: 'weekly', interval: 2 })],
    [
      new RegExp(`\\bevery (${NUMBER_WORD}) (day|week|month|year)s\\b`, 'i'),
      (m) => ({
        freq: UNITS[m[2]!.toLowerCase() as keyof typeof UNITS],
        interval: NUMBER_WORDS[m[1]!.toLowerCase()]!,
      }),
    ],
    [
      new RegExp(`(?<![a-zäöü])alle (${NUMBER_WORD}) (tage|wochen|monate|jahre)(?![a-zäöü])`, 'i'),
      (m) => ({
        freq: UNIT_DE[m[2]!.toLowerCase() as keyof typeof UNIT_DE],
        interval: NUMBER_WORDS[m[1]!.toLowerCase()]!,
      }),
    ],
    [
      new RegExp(
        `(?<![a-zäöü])jede[nms]? (zweite|dritte|vierte)[nms]? (${WOCHENTAGE.join('|')})(?![a-zäöü])`,
        'i',
      ),
      (m) => ({
        freq: 'weekly',
        interval: NTH[m[1]!.toLowerCase()]!,
        days: dayList(m[2]!, WOCHENTAGE),
      }),
    ],
    [
      /(?<![a-zäöü])jede[nms]? (zweite|dritte|vierte)[nms]? (tag|woche|monat|jahr)(?![a-zäöü])/i,
      (m) => ({
        freq: UNIT_DE[m[2]!.toLowerCase() as keyof typeof UNIT_DE],
        interval: NTH[m[1]!.toLowerCase()]!,
      }),
    ],
    // Every day at a part of it: "every morning", "jeden Abend"
    [
      /(?<![a-zäöü])(?:(?:every|each) (morning|afternoon|evening|night)|jeden (morgen|vormittag|mittag|nachmittag|abend))(?![a-zäöü])/i,
      (m) => ({
        repeat: { freq: 'daily', interval: 1 },
        time: DAILY_PARTS[(m[1] ?? m[2])!.toLowerCase()]!,
      }),
    ],
    // "mondays", "montags", "weekdays", "werktags": a rule only at the end ("Mondays report" isn't)
    [
      new RegExp(
        `(?<![a-zäöü])(?:on )?(${Object.keys(PLURAL_DAYS).join('|')})(?![a-zäöü])${AT_END}`,
        'i',
      ),
      (m) => ({ freq: 'weekly', interval: 1, days: PLURAL_DAYS[m[1]!.toLowerCase()]! }),
    ],
    // "every last day of the month", "monthly on the last day", "jeden Monatsletzten", ...
    [
      /\b(?:every (?:last day of (?:the )?month|month end)|(?:every month|monthly) on the last day|on the last day of (?:every|each) month)\b/i,
      () => withLast({ freq: 'monthly', interval: 1 }, true),
    ],
    [
      /\b(?:jeden monatsletzten|(?:jeden monat|monatlich) am (?:monatsletzten|letzten tag)|am letzten (?:tag )?jedes monats)(?![a-zäöü])/i,
      () => withLast({ freq: 'monthly', interval: 1 }, true),
    ],
    [/\b(?:every day|daily)\b/i, () => ({ freq: 'daily', interval: 1 })],
    [/\bevery weekdays?\b/i, () => ({ freq: 'weekly', interval: 1, days: [1, 2, 3, 4, 5] })],
    [
      new RegExp(`\\bevery (${DAY_NAME}(?:(?:,\\s*|\\s+and\\s+|\\s+)${DAY_NAME})*)\\b`, 'i'),
      (m) => ({ freq: 'weekly', interval: 1, days: dayList(m[1]!, WEEKDAYS) }),
    ],
    [
      /\bevery (\d+) (day|week|month|year)s?\b/i,
      (m) => ({
        freq: UNITS[m[2]!.toLowerCase() as keyof typeof UNITS],
        interval: Math.min(999, Math.max(1, Number(m[1]))),
      }),
    ],
    [
      /\b(?:every (day|week|month|year)|(daily|weekly|monthly|yearly|annually))\b/i,
      (m) => ({
        freq: m[1]
          ? UNITS[m[1].toLowerCase() as keyof typeof UNITS]
          : m[2]!.toLowerCase() === 'annually'
            ? 'yearly'
            : (m[2]!.toLowerCase() as Repeat['freq']),
        interval: 1,
      }),
    ],
    // German: "täglich", "jeden Werktag", "jeden Montag und Freitag", "alle 2 Wochen", ...
    [/\b(?:jeden tag|täglich)(?![a-zäöü])/i, () => ({ freq: 'daily', interval: 1 })],
    [/\bjeden werktag\b/i, () => ({ freq: 'weekly', interval: 1, days: [1, 2, 3, 4, 5] })],
    [
      new RegExp(`\\bjeden (${TAG_NAME}(?:(?:,\\s*|\\s+und\\s+|\\s+)${TAG_NAME})*)\\b`, 'i'),
      (m) => ({ freq: 'weekly', interval: 1, days: dayList(m[1]!, WOCHENTAGE) }),
    ],
    [
      /\balle (\d+) (tage|wochen|monate|jahre)\b/i,
      (m) => ({
        freq: EINHEITEN[m[2]!.toLowerCase() as keyof typeof EINHEITEN],
        interval: Math.min(999, Math.max(1, Number(m[1]))),
      }),
    ],
    [/\b(?:jede woche|wöchentlich)(?![a-zäöü])/i, () => ({ freq: 'weekly', interval: 1 })],
    [/\b(?:jeden monat|monatlich)\b/i, () => ({ freq: 'monthly', interval: 1 })],
    [/(?<![a-zäöü])(?:jedes jahr|jährlich)\b/i, () => ({ freq: 'yearly', interval: 1 })],
  ];
  for (const [re, make] of rules) {
    const m = text.match(re);
    const made = m && make(m);
    if (m && made) {
      const start = m.index!;
      let end = start + m[0].length;
      const rule: Rule = 'freq' in made ? { repeat: made } : made;
      const { repeat } = rule;
      // "every 3 days after completion" / "alle 3 Tage nach Erledigung"
      const mode = text.slice(end).match(/^\s+(?:after completion|nach erledigung)(?![a-zäöü])/i);
      if (mode) {
        end += mode[0].length;
        repeat.from = 'done';
      }
      return { ...rule, rest: text.slice(0, start) + ' ' + text.slice(end), start, end };
    }
  }
  return null;
}

/**
 * The first day from `today` on that a weekly rule with named days (or a monthly one on the last
 * day) falls: today only while `time` is still ahead ("every monday 10am" on a Monday at noon is
 * next Monday).
 */
function firstDay(repeat: Repeat, today: string, now: Date, time: string | null = null): string {
  const past = time !== null && time <= clockAt(now);
  if (repeat.freq === 'monthly' && repeat.last)
    return monthEnd(past && monthEnd(today) === today ? addDays(today, 1) : today);
  if (repeat.freq === 'daily' && past) return addDays(today, 1);
  if (repeat.freq !== 'weekly' || !repeat.days?.length) return today;
  for (let i = past ? 1 : 0; i < 8; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    if (repeat.days.includes(d.getDay())) return addDays(today, i);
  }
  return today;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** The time of day `d` shows, "09:30" */
const clockAt = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Reads a start date (`when`) from what's typed into quick add: "dentist friday 3pm" is
 * "dentist", starting Friday at 15:00. Dates are always in the future ("monday" is the next
 * Monday). A month alone ("march") isn't a date, and neither are plain numbers.
 */
export function parseQuickAdd(
  input: string,
  now = new Date(),
  locale: Reading = 'en',
  lists: ListName[] = [],
  ignore: string[] = [],
): QuickAdd {
  const { spans: _, stay: _s, ...q } = parse(input, now, locale, lists, ignore);
  return q;
}

/**
 * Reads text that is all date, as the When menu's field and the CLI's `--start`/`--repeat` do:
 * "fri 3pm", "every 2 weeks", "tomorrow {next fri}". Null while some of it isn't a date or a
 * repeat ("fri 3pm please"), rather than half of it. The caller says which parts it needs.
 */
export function parseWhenText(
  text: string,
  now = new Date(),
  locale: Reading = 'en',
): Pick<QuickAdd, 'when' | 'repeat' | 'deadline' | 'evening'> | null {
  const typed = text.trim().replace(/\s+/g, ' ');
  if (!typed) return null;
  // The parser reads dates around a title; this one is all date, so it gets a stand-in title.
  const q = parseQuickAdd(`x ${typed}`, now, { ...readingOf(locale), allDate: true });
  // ("fri #home" or "!high" aren't all date either, u6vvre0Z.)
  if (q.title !== 'x' || q.tags.length || q.priority) return null;
  if (!q.when && !q.repeat && !q.deadline && !q.evening) return null;
  return { when: q.when, repeat: q.repeat, deadline: q.deadline, evening: q.evening };
}

/**
 * Where in what's typed the words are that set the date, the repeat or the list: [start, end)
 * pairs, for showing them marked in the field. `ignore`: phrases kept as text (see `ignored`).
 */
export function dateSpans(
  input: string,
  now = new Date(),
  locale: Reading = 'en',
  lists: ListName[] = [],
  ignore: string[] = [],
): Span[] {
  return parse(input, now, locale, lists, ignore).spans;
}

/** `stay`: the ones of `spans` whose words stay in the title wherever they stand (a range of days) */
type Spans = { spans: Span[]; stay?: Span[] };
/**
 * A date found in the text; `day`: its words name a day, not just a time ("10am", "tonight");
 * `clock`: its time is written as one ("8pm", "um 20 Uhr"), not a part of the day's ("evening");
 * `morning`: the a.m. time an hour without am/pm also stands for, when `when` took the p.m. one.
 */
type Found = Omit<QuickAdd, 'tags' | 'priority' | 'listId' | 'text' | 'deadline'> & {
  start: number;
  end: number;
  day: boolean;
  clock: boolean;
  morning?: string;
  /** Its words stay in the title: "24.12.-31.12." starts on the 24th and still says until when */
  stays?: boolean;
};

function parse(
  input: string,
  now: Date,
  locale: Reading,
  lists: ListName[],
  ignore: string[] = [],
): QuickAdd & Spans {
  const q = parseAll(input, now, locale, lists, ignore);
  return { ...q, spans: joined(q.spans) };
}

/**
 * Spans in order, the ones that overlap as one: "weekly noon" was a repeat's span inside the
 * date's, and the field (which draws spans that don't overlap) left "noon" unmarked (u6vvre0Z).
 */
function joined(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const span of [...spans].sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
    const last = out.at(-1);
    if (last && span[0] < last[1] && last[2] === span[2]) {
      if (span[1] > last[1]) out[out.length - 1] = [last[0], span[1], ...last.slice(2)] as Span;
    } else out.push(span);
  }
  return out;
}

function parseAll(
  input: string,
  now: Date,
  locale: Reading,
  lists: ListName[],
  ignore: string[] = [],
): QuickAdd & Spans {
  const off = ignored(input, ignore);
  const m = marks(input, lists, off, now, locale);
  // Only marks, no title: keep the text as typed.
  if (!m.rest.trim()) {
    const all = { text: input, at: Array.from({ length: input.length }, (_, i) => i) };
    const dates = parseDates(all, now, locale, off);
    return { ...dates, text: oneLine(input), tags: [], priority: 0, listId: null, deadline: null };
  }
  const dates = parseDates(m, now, locale, off);
  const extra = [m.listSpan, m.deadlineSpan].filter((s): s is Span => !!s);
  return {
    ...dates,
    text:
      withoutDates(
        m,
        dates.spans.filter((s) => !dates.stay?.includes(s)),
      ) || oneLine(m.rest),
    spans: extra.length
      ? [...apart(input, dates.spans, extra), ...extra].sort((a, b) => a[0] - b[0])
      : dates.spans,
    tags: m.tags,
    priority: m.priority,
    listId: m.listId,
    deadline: m.deadline,
  };
}

/**
 * Date spans without the marks typed inside them: "friday ~Shop 3pm" is read as one date around
 * the list's name, and marked as two, so the list's mark shows too (the field draws spans that
 * don't overlap, u6vvre0Z).
 */
function apart(input: string, dates: Span[], marks: Span[]): Span[] {
  let out = dates;
  for (const [ms, me] of marks)
    out = out.flatMap((span): Span[] => {
      const [s, e] = span;
      if (me <= s || ms >= e) return [span];
      let left = ms;
      while (left > s && /\s/.test(input[left - 1]!)) left--;
      let right = me;
      while (right < e && /\s/.test(input[right]!)) right++;
      return [...(left > s ? [[s, left] as Span] : []), ...(right < e ? [[right, e] as Span] : [])];
    });
  return out;
}

/** Little words a date at a title's end leaves behind: "Taxes by friday", "Steuer bis Freitag". */
const BEFORE_DATE =
  /(?:^|\s+)(?:on|by|at|for|until|till|before|due|from|am|um|bis|ab|zum|zur|für|vor|spätestens)$/iu;

/**
 * `m.text` without the date and repeat words (`spans`, in typed positions) that stand at its
 * start or end, peeled from both sides as long as only spaces lie between them, and without a
 * little word such a date at the end leaves behind (`BEFORE_DATE`). One line; empty when
 * nothing else is left.
 */
function withoutDates(m: Mapped, spans: Span[]): string {
  const inSpan = (i: number) => spans.findIndex(([s, e]) => m.at[i]! >= s && m.at[i]! < e);
  let start = 0;
  let end = m.text.length;
  // Each side: skip spaces, then a whole span if one starts there; until a word that isn't one.
  for (;;) {
    while (start < end && /\s/.test(m.text[start]!)) start++;
    const k = start < end ? inSpan(start) : -1;
    if (k < 0) break;
    while (start < end && inSpan(start) === k) start++;
  }
  let peeledEnd = false;
  for (;;) {
    while (end > start && /\s/.test(m.text[end - 1]!)) end--;
    const k = end > start ? inSpan(end - 1) : -1;
    if (k < 0) break;
    while (end > start && inSpan(end - 1) === k) end--;
    peeledEnd = true;
    // A little word between two of them goes with them ("jedes Jahr ab 24.12.")
    const little = m.text.slice(start, end).trimEnd().match(BEFORE_DATE);
    if (little && little.index! > 0 && inSpan(start + little.index! - 1) >= 0) {
      end = start + little.index!;
    }
  }
  let kept = oneLine(m.text.slice(start, end));
  if (peeledEnd) kept = kept.replace(BEFORE_DATE, '');
  // "On Friday call mom" is "Call mom": a title typed with a capital keeps it.
  const first = m.text.trimStart()[0];
  if (start > 0 && first && first !== first.toLowerCase()) {
    kept = kept.charAt(0).toUpperCase() + kept.slice(1);
  }
  return kept;
}

/** [start, end) in `m.text` as a span of what was typed */
const typed = (m: Mapped, start: number, end: number): [number, number] => [
  m.at[start]!,
  m.at[end - 1]! + 1,
];

function parseDates(
  m: Mapped,
  now: Date,
  locale: Reading,
  off: [number, number][] = [],
): Omit<QuickAdd, 'tags' | 'priority' | 'listId' | 'text' | 'deadline'> & Spans {
  // Words kept as text are blanked out for reading; titles come from the text as typed.
  const input = masked(m, off);
  const plain = {
    title: m.text.replace(/\s+/g, ' ').trim(),
    when: null,
    match: null,
    repeat: null,
    evening: false,
    spans: [],
  };
  // Nothing to read (a new task's empty title, on every card opening): no parsers run.
  if (!input.trim()) return plain;
  const rep = parseRepeat(input);
  const rest = rep ? cut(m, rep.start, rep.end, ' ') : m;
  const found = parseDate(masked(rest, off), now, locale);
  // A repeat phrase read only in part stays text, with the date in it: better no rule than a
  // wrong one (review 06#4).
  const half = halfRead(masked(rest, off), rep ? rep.start : null, found);
  if (half) return parseDates(m, now, locale, [...off, typed(rest, half[0], half[1])]);
  const dated = found && {
    ...found,
    title: oneLine(rest.text.slice(0, found.start) + rest.text.slice(found.end)),
  };
  const dateSpan = dated ? [typed(rest, dated.start, dated.end)] : [];
  const stay = dated?.stays ? dateSpan : [];
  if (!rep) {
    if (!dated) return plain;
    const { start: _s, end: _e, day: _d, clock: _c, morning: _m, stays: _k, ...d } = dated;
    return { ...d, spans: dateSpan, stay };
  }
  const title = (dated?.title ?? rest.text).replace(/\s+/g, ' ').trim();
  if (!title) return plain;
  const today = localDate(now);
  // A time alone ("every monday 10am") names no day: the rule's first weekday is the date. Its
  // hour is as written: whether 10:00 is still ahead today doesn't matter on another day.
  // A rule with its own day ("every 15th", "every dec 24") starts on it; a time from its words
  // ("every morning") is the time unless one is written.
  const own = rep.first?.(today, now) ?? null;
  if (rep.first && !own) return parseDates(m, now, locale, [...off, typed(m, rep.start, rep.end)]);
  const repeat = own?.day ? { ...rep.repeat, day: own.day } : rep.repeat;
  const snap =
    !dated || (!dated.day && (!!repeat.days?.length || !!repeat.last || !!own || !!rep.time));
  const time = (snap && dated?.morning) || (dated?.when?.time ?? null) || rep.time || null;
  const when = own
    ? { date: own.date, time }
    : snap
      ? { date: firstDay(repeat, today, now, time), time }
      : { ...dated.when!, time: dated.when!.time ?? time };
  return {
    title,
    when,
    match: dated?.match ?? null,
    repeat,
    evening: dated?.evening ?? false,
    spans: [typed(m, rep.start, rep.end), ...dateSpan].sort((a, b) => a[0] - b[0]),
    stay,
  };
}

/** More to a repeat rule than it read: "every month| on the 15th", "every 2 weeks on mon| and fri" */
const RULE_GOES_ON = [
  new RegExp(
    `^(?:\\s*,\\s*|\\s+(?:and|on)\\s+)(?:the\\s+(?:\\d{1,2}(?:st|nd|rd|th)?|first|second|third|fourth|last)|\\d{1,2}(?:st|nd|rd|th)|(?:the\\s+)?weekends?|${DAY_NAME})(?![\\p{L}\\p{N}])`,
    'iu',
  ),
  new RegExp(
    `^(?:\\s*,\\s*|\\s+(?:und|am|an)\\s+)(?:den\\s+)?(?:\\d{1,2}\\.(?!\\d)|ersten|letzten|wochenenden?|(?:${WOCHENTAGE.join('|')})e?n?s?)(?![\\p{L}\\p{N}])`,
    'iu',
  ),
  /^\s+am\s+(?:mo|di|mi|do|fr|sa|so)\.?(?![\p{L}\p{N}])/iu,
];
/** "every"/"jeden" (and "every other", "jeden zweiten", "alle zwei") right before a date */
const RULE_BEFORE =
  /(?<![\p{L}\p{N}])(?:(?:every|each|jede[nmrs]?)(?:\s+(?:other|second|third|fourth|\d{1,2}(?:st|nd|rd|th|\.)?|zweite[nmrs]?|dritte[nmrs]?|vierte[nmrs]?))?|alle\s+(?:zwei|drei|vier|fünf|sechs))\s+$/iu;

/**
 * Where a repeat phrase was read only in part, [start, end) in `text`: a rule with more after it
 * than it read ("rent every month on the 15th": monthly from today; "every 2 weeks on mon and fri":
 * Fridays lost), or "every" in front of a date that isn't a rule ("clean every weekend", "Sport
 * jeden zweiten Montag": a one-off day). `repAt`: where the rule was cut out of `text` (one space
 * stands there).
 */
function halfRead(
  text: string,
  repAt: number | null,
  found: Found | null,
): [number, number] | null {
  if (repAt !== null) {
    let end = repAt + 1;
    // The date right after the rule belongs to it ("every 2 weeks on mon")
    if (found && found.start >= end && !text.slice(end, found.start).trim()) end = found.end;
    const more = RULE_GOES_ON.map((re) => text.slice(end).match(re)).find((x) => x);
    if (more) return [repAt, end + more[0].length];
  }
  const before = found && text.slice(0, found.start).match(RULE_BEFORE);
  return before ? [before.index!, found.end] : null;
}

/** Parts of the day said in words, and the time each stands for */
const DAY_PARTS: Record<string, string> = {
  morning: '09:00',
  noon: '12:00',
  midday: '12:00',
  afternoon: '14:00',
  evening: '18:00',
  tonight: '20:00',
  night: '20:00',
  früh: '09:00',
  morgens: '09:00',
  vormittag: '10:00',
  vormittags: '10:00',
  mittag: '12:00',
  mittags: '12:00',
  nachmittag: '14:00',
  nachmittags: '14:00',
  abend: '18:00',
  abends: '18:00',
  nacht: '20:00',
  nachts: '20:00',
};
const PART = `(${Object.keys(DAY_PARTS).join('|')})`;
/** A part of the day in a date ("tomorrow morning", "heute Abend") */
const PART_IN = new RegExp(`(?<![\\p{L}])${PART}(?![\\p{L}])`, 'iu');
/** One right after a date ("morgen früh", "Freitag abends") */
const PART_AFTER = new RegExp(`^\\s+${PART}(?![\\p{L}])`, 'iu');
/**
 * One on its own, then today (tomorrow once it's past): "this evening", "in the morning",
 * "tonight", "abends"; not a bare "morning" ("morning pages").
 */
const PART_ALONE = new RegExp(
  `(?<![\\p{L}])(?:(?:this|in the) (morning|afternoon|evening)|(tonight)|(morgens|vormittags|mittags|nachmittags|abends|nachts))(?![\\p{L}])`,
  'iu',
);

/**
 * "call mom this evening": today (or tomorrow) at the part of the day's time. `whole`: the text
 * must be the date and nothing else (a "{…}" deadline).
 */
function dayPartAlone(text: string, now: Date, whole = false): Found | null {
  const found = text.match(PART_ALONE);
  if (!found) return null;
  const part = (found[1] ?? found[2] ?? found[3])!.toLowerCase();
  const time = DAY_PARTS[part]!;
  const today = localDate(now);
  const nowAt = clockAt(now);
  // "in the evening" typed at 19:00 is this evening, not tomorrow's, until it's late (review 06#10)
  const thisEvening = time <= nowAt && nowAt < LATE && (part === 'evening' || part === 'abends');
  const date = time > nowAt || thisEvening ? today : addDays(today, 1);
  const start = found.index!;
  const end = start + found[0].length;
  const title = (text.slice(0, start) + text.slice(end)).replace(/\s+/g, ' ').trim();
  if (whole ? title : !title) return null;
  return {
    title,
    when: { date, time: thisEvening ? null : time },
    match: found[0],
    repeat: null,
    evening: thisEvening,
    start,
    end,
    day: false,
    clock: false,
  };
}

/** From when "in the evening" means tomorrow's */
const LATE = '22:00';

/** Said as this evening: "tonight", "this evening", "heute Abend" */
const EVENING_WORDS = /(?<![\p{L}])(?:tonight|this evening|heute abends?)(?![\p{L}])/iu;

/**
 * "tonight" and the like mean Today's "This Evening" part: today, whatever time it is, without a
 * time unless one is written next to it ("tonight 8pm", "heute Abend 20 Uhr"; review 06#10).
 */
function parseDate(
  text: string,
  now: Date,
  locale: Reading,
  whole = false,
): ReturnType<typeof parseDateWords> {
  const d = parseDateWords(text, now, locale, whole);
  if (!d || !d.match || !EVENING_WORDS.test(d.match)) return d;
  const time = d.clock ? (d.when?.time ?? null) : null;
  return { ...d, when: { date: localDate(now), time }, evening: true, day: true };
}

/**
 * A date in digits and dots: "24.12.", "24.12.2027", "24.12.27", with "am"/"den" before it.
 * Always day.month, whatever the language (nobody writes the month first with dots). Without a
 * year it ends in a dot: "12.10" is a price or a version.
 */
const DOTTED =
  /(?<![\p{L}\p{N}.])(?:(?:am|den)\s+)?(\d{1,2})\.(\d{1,2})\.(?:(\d{4}|\d{2})(?![\p{L}\p{N}.]))?(?![\p{L}\p{N}])/giu;

/** A word whose number isn't a date: "Release 1.2.", "Kapitel 3.4." */
const NUMBERED =
  /(?<![\p{L}])(?:version|release|v|kapitel|chapter|abschnitt|section|punkt|schritt|step|teil|part|seite|page|nr\.?|no\.?|§)\s*$/iu;

/**
 * A day found by our own matchers: where it stands, its date, `range` (its words stay in the
 * title), `strong` (it wins over a day chrono found: only digits and dots, which chrono misreads).
 */
type Dotted = { index: number; end: number; date: string; range: boolean; strong?: boolean };
/** After a dotted date: until another one */
const RANGE_UNTIL =
  /^\s*(?:[-–]|bis(?:\s+zum)?)\s*\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2})?(?![\p{L}\p{N}])/iu;
/** Before a dotted date: from a day of its month ("24.-") */
const RANGE_FROM = /(?<![\p{L}\p{N}.])(\d{1,2})\.\s*[-–]\s*$/u;

/** The first dotted date in `text`: where it stands and its day (without a year: its next time). */
function dotted(text: string, now: Date): Dotted | null {
  for (const found of text.matchAll(DOTTED)) {
    const [day, month] = [Number(found[1]), Number(found[2])];
    const year = found[3] ? Number(found[3]) + (found[3].length === 2 ? 2000 : 0) : null;
    if (year === null && NUMBERED.test(text.slice(0, found.index))) continue;
    const at = (y: number) => new Date(y, month - 1, day);
    let d = at(year ?? now.getFullYear());
    if (d.getMonth() !== month - 1 || d.getDate() !== day) continue;
    if (year === null && localDate(d) < localDate(now)) d = at(now.getFullYear() + 1);
    let [index, end] = [found.index, found.index + found[0].length];
    // A range starts on its first day: "24.12.-31.12.", "24.12. bis 31.12.", "24.-31.12."
    const until = text.slice(end).match(RANGE_UNTIL);
    const from = until ? null : text.slice(0, index).match(RANGE_FROM);
    if (until) end += until[0].length;
    if (from) {
      const first = new Date(d.getFullYear(), month - 1, Number(from[1]));
      if (first.getMonth() === month - 1 && first < d) [d, index] = [first, from.index!];
    }
    return { index, end, date: localDate(d), range: !!until || index < found.index, strong: true };
  }
  return null;
}

/** "12.10" without its last dot: only after a little word, or (not silent) as the last word */
const BARE_DOTTED = /(?<![\p{L}\p{N}.])(\d{1,2})\.(\d{1,2})(?![\p{L}\p{N}.,:])/gu;
/**
 * What may follow a bare day of the month for it to be one: the end, a mark, a time, or a
 * little word ("the 24th at 3pm", "am 1. um 15 Uhr"), not a noun ("the 3rd quarter", "zum 3.
 * Geburtstag").
 */
const DAY_ENDS =
  '(?=\\s*(?:$|[,;:!?)])|\\s+(?:at|by|on|for|about|with|to|and|or|before|after|from|until|till|um|und|ab|bis|für|wegen|mit)(?![\\p{L}])|\\s+\\d)';
/** "the 24th", "24th": a day of the month */
const ORDINAL = new RegExp(
  `(?<![\\p{L}\\p{N}])(the\\s+)?(\\d{1,2})(?:st|nd|rd|th)(?![\\p{L}\\p{N}])${DAY_ENDS}`,
  'giu',
);
/** "am 1.", "bis zum 3.": a day of the month, the German way */
const AM_DAY = new RegExp(
  `(?<![\\p{L}])(?:am|bis zum|zum|ab dem|vom)\\s+(\\d{1,2})\\.(?![\\p{L}\\p{N}.])${DAY_ENDS}`,
  'giu',
);
/** "am Wochenende": the coming Saturday ("Wochenende" alone only as the last word) */
const WEEKEND_DE =
  /(?<![\p{L}])((?:am|übers|dieses|nächstes|kommendes|zum|bis zum)\s+)?wochenende(?![\p{L}])/iu;
/** "Ende des Monats", "zum Monatsende": its last day ("Monatsende" alone only as the last word) */
const MONTH_END_DE =
  /(?<![\p{L}])((?:zum|am|bis zum|bis)\s+)?(?:monatsende|ende des monats|ende (?:dieses )?monats)(?![\p{L}])/iu;

/** The day of the month `day` from today on (skipping months too short for it) */
function nextDayOfMonth(day: number, now: Date): string | null {
  if (day < 1 || day > 31) return null;
  const today = localDate(now);
  for (let i = 0; i < 3; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, day);
    if (d.getDate() === day && localDate(d) >= today) return localDate(d);
  }
  return null;
}

/** The next "day.month" from today on, or null for no such day */
function nextDayMonth(day: number, month: number, now: Date): string | null {
  for (const y of [now.getFullYear(), now.getFullYear() + 1]) {
    const d = new Date(y, month - 1, day);
    if (d.getMonth() !== month - 1 || d.getDate() !== day) return null;
    if (localDate(d) >= localDate(now)) return localDate(d);
  }
  return null;
}

/**
 * A day our own matchers find in forms chrono doesn't read: "am 12.10", "the 24th", "am 1.",
 * "am Wochenende", "Ende des Monats". A doubtful one (a bare number as the last word) isn't
 * read where nothing shows it (`silent`).
 */
function ownDay(
  text: string,
  now: Date,
  reading: Required<ReadingOptions>,
  whole: boolean,
): Dotted | null {
  const atEnd = (end: number) => whole || (!reading.silent && !text.slice(end).trim());
  const ahead = (index: number) => DATE_AHEAD.test(text.slice(0, index));
  for (const f of text.matchAll(BARE_DOTTED)) {
    const end = f.index + f[0].length;
    if (NUMBERED.test(text.slice(0, f.index))) continue;
    // A time may follow it: "am 12.10 um 15 Uhr"
    const timeAfter = /^\s+(?:um|at)\s+\d/i.test(text.slice(end));
    if (!ahead(f.index) && !atEnd(end) && !(timeAfter && !reading.silent)) continue;
    const date = nextDayMonth(Number(f[1]), Number(f[2]), now);
    if (date) return { index: f.index, end, date, range: false };
  }
  for (const f of text.matchAll(ORDINAL)) {
    const end = f.index + f[0].length;
    if (!f[1] && !ahead(f.index) && !atEnd(end)) continue;
    const date = nextDayOfMonth(Number(f[2]), now);
    if (date) return { index: f.index, end, date, range: false };
  }
  for (const f of text.matchAll(AM_DAY)) {
    const date = nextDayOfMonth(Number(f[1]), now);
    if (date) return { index: f.index, end: f.index + f[0].length, date, range: false };
  }
  const weekend = text.match(WEEKEND_DE);
  if (weekend && (weekend[1] || atEnd(weekend.index! + weekend[0].length))) {
    const date = addDays(localDate(now), (6 - now.getDay() + 7) % 7);
    return { index: weekend.index!, end: weekend.index! + weekend[0].length, date, range: false };
  }
  const end = text.match(MONTH_END_DE);
  // "Ende des Monats" says it; "Monatsende" alone may be a noun ("Monatsende Abschluss")
  if (end && (end[1] || /\s/.test(end[0].trim()) || atEnd(end.index! + end[0].length))) {
    const date = monthEnd(localDate(now));
    return { index: end.index!, end: end.index! + end[0].length, date, range: false };
  }
  return null;
}

/**
 * Spoken German times chrono doesn't read, as the clock time it does, in the same number of
 * characters: "halb 3" is "2:30", "viertel nach 3" "3:15", "viertel vor 3"/"dreiviertel 3" "2:45".
 */
const SPOKEN_TIME =
  /(?<![\p{L}])(halb|viertel nach|viertel vor|dreiviertel)\s+(\d{1,2})(?![\p{L}\p{N}:.])/giu;
/** "24 Dezember": chrono's German reader wants "24. Dezember" */
const DAY_MONAT = new RegExp(`(?<![\\p{N}.])(\\d{1,2}) (?=(?:${MONAT})\\.?(?![\\p{L}]))`, 'giu');

/** `text` with the spoken times written as clock times, and the stretches that were rewritten */
function clockTimes(text: string): { text: string; rewritten: [number, number][] } {
  const rewritten: [number, number][] = [];
  let out = text.replace(DAY_MONAT, (_, d: string) => `${d}.`);
  out = out.replace(SPOKEN_TIME, (all: string, how: string, h: string, at: number) => {
    const hour = Number(h);
    if (hour < 1 || hour > 24) return all;
    const kind = how.toLowerCase();
    const [hh, mm] =
      kind === 'viertel nach' ? [hour, 15] : kind === 'halb' ? [hour - 1, 30] : [hour - 1, 45];
    rewritten.push([at, at + all.length]);
    return `${hh === 0 ? 12 : hh}:${pad(mm)}`.padEnd(all.length, ' ');
  });
  return { text: out, rewritten };
}

/** [from, end) grown to cover every rewritten stretch it touches */
function widen(from: number, end: number, rewritten: [number, number][]): [number, number] {
  for (const [s, e] of rewritten)
    if (s < end && from < e) [from, end] = [Math.min(from, s), Math.max(end, e)];
  return [from, end];
}

/** "next month", "nächstes Jahr": its first day */
const NEXT_PERIOD = /^(?:next|nächste[nrs]?|kommende[nrs]?)\s+(month|year|monat|jahr)$/i;

// "now" is no date: "Call now" stays a title.
const NOW_WORDS = /^(right\s+)?now$|^jetzt$/i;

/**
 * A short day name ("Do", "So", "sun") alone as the first word with more after it is text: "Do
 * the dishes", "So ein Mist", "Sat prep" (review 06#3). Elsewhere, or
 * with more date words ("Do 15 Uhr"), it's still the day.
 */
const SHORT_DAY = /^(?:mo|di|mi|do|fr|sa|so|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)\.?$/i;
const shortDayFirst = (text: string, index: number, words: string) =>
  SHORT_DAY.test(words.trim()) &&
  !text.slice(0, index).trim() &&
  !!text.slice(index + words.length).trim();

/** An hour written with a leading zero ("05:00", "07 Uhr") is the morning's, am/pm or not. */
const ZERO_HOUR = /(?<![\d.:])0\d(?:[:.]\d\d|\s*uhr)/i;

type Chrono = typeof en.casual;
/** One of chrono's finds */
type Result = ReturnType<Chrono['parse']>[number];

/** A length of time, not a time: "5 min", "2h", "30 sec", "2 Std". With "in" before it it's a time. */
const DURATION =
  /^\d+(?:[.,]\d+)?\s*(?:h|hrs?|hours?|m|mins?|minutes?|s|secs?|seconds?|d|days?|w|wks?|weeks?|mo|months?|y|yrs?|years?|std|stunden?|minuten?|sek|sekunden?|tage?n?|wochen?|monate?n?|jahre?n?)\.?$/i;
/** "9-10": two numbers, no time said */
const NUMBER_RANGE = /^\d{1,2}\s*[-–]\s*\d{1,2}$/;
/** "12/24": a day and a month, or a fraction, a ratio, "24/7" */
const SLASHED = /(?<!\d)\d{1,2}\/\d{1,2}(?!\d)/;
/** A little word that says a date follows */
const DATE_AHEAD =
  /(?<![\p{L}])(?:on|by|until|till|due|from|before|am|bis|ab|vom|zum|vor|für)\s+$/iu;
/** Words before "Morgen" that make it the morning */
const MORNING_AHEAD = /(?<![\p{L}])(?:guten|schönen|am|jeden|den|diesen|der|des|dem)\s+$/iu;
/** A word before a weekday that chrono's German reader leaves out: the one after next, the coming, the past one */
const DAY_LEAD = /(?<![\p{L}])(übernächste[nrs]?|kommende[nrs]?|vergangene[nrs]?)\s+$/iu;
/** A find that says the past one: "last friday", "letzten Freitag" */
const PAST_ONE = /^(?:last|letzte[nrs]?)\s/i;
/** Weeks added to a day: "Freitag in einer Woche", "morgen in 2 Wochen", "friday in a week" */
const WEEKS_ON = /^\s+in\s+(einer|a|\d{1,2})\s+(?:wochen?|weeks?)(?![\p{L}])/iu;
/** "übernächste Woche": in two weeks */
const WEEK_AFTER_NEXT = /(?<![\p{L}])übernächste[nr]?\s+woche(?![\p{L}])/iu;
/** A two-letter German day name inside a find */
const GERMAN_SHORT = /(?<![\p{L}\p{N}])(mo|di|mi|do|fr|sa|so)(?![\p{L}\p{N}])/iu;
/** The words a short German day follows: "am Do", "bis Fr", "ab Mo" */
const DAY_AHEAD = /(?<![\p{L}])(am|bis|ab|für|vor|seit|zum)\s+$/iu;

/**
 * Whether a two-letter German day name ("Do", "So", "Mi") in a find is meant as the day. They're
 * words in both languages ("Things to do", "not so fast", "do re mi"), so only when something says
 * so: more date words in the same find ("Do 15 Uhr"), a little word before it ("bis Do"; "am" only
 * with a capital or at the end: "I am so tired"), or a capital and then a dot ("Mo.") or the
 * title's end ("Müll Do"). lower-case "müll do" is text.
 */
function shortDayMeant(r: Result, text: string, reading: Required<ReadingOptions>, whole: boolean) {
  const found = r.text.match(GERMAN_SHORT);
  if (!found || !r.start.isCertain('weekday')) return true;
  // All date, in German: "do" in the When field is Thursday (in English "so" is on its way to
  // "someday")
  if (whole || (reading.allDate && reading.language === 'de')) return true;
  const more = (r.text.slice(0, found.index) + r.text.slice(found.index! + 2))
    .replace(/(?<![\p{L}])(?:am|bis|ab|für|vor|seit|zum)(?![\p{L}])/giu, '')
    .replace(/[\s,.]/g, '');
  if (more) return true;
  const at = r.index + found.index!;
  const after = text.slice(at + 2);
  const capital = /^[A-ZÄÖÜ][a-zäöü]$/.test(found[1]!);
  const ahead = text.slice(0, at).match(DAY_AHEAD);
  if (ahead && (capital || ahead[1]!.toLowerCase() !== 'am' || !after.trim())) return true;
  if (!capital) return false;
  if (/^\.(?=\s|$)/.test(after)) return true;
  return !after.trim() && !reading.silent;
}

/**
 * Whether one of chrono's finds counts as the task's date. Every "is this a date?" rule is here;
 * chrono only says what the words could mean. `german`: found by the German reader; `slashes`:
 * this reader's slashed dates count.
 */
function accept(
  r: Result,
  text: string,
  german: boolean,
  slashes: boolean,
  reading: Required<ReadingOptions>,
  whole: boolean,
): boolean {
  const words = r.text.trim();
  const s = r.start;
  // "next month", not "next year's budget"
  if (NEXT_PERIOD.test(words))
    return !/^['’]s(?![\p{L}])/u.test(text.slice(r.index + r.text.length));
  if (!(s.isCertain('day') || s.isCertain('weekday') || s.isCertain('hour'))) return false;
  // A plain number, "now", a short day as the first word ("Do the dishes")
  if (/^\d+$/.test(words) || NOW_WORDS.test(words)) return false;
  if (shortDayFirst(text, r.index, r.text)) return false;
  // "Guten Morgen", "am Morgen": the morning, not tomorrow
  if (german && /^morgen$/i.test(words) && MORNING_AHEAD.test(text.slice(0, r.index))) return false;
  // "Stretch 5 min", "Study 2h", "Meeting 9-10"; "15h" is 15 Uhr (13 to 23: no task's length)
  const clockH = german && /^(?:1[3-9]|2[0-3])\s?h$/i.test(words);
  if ((DURATION.test(words) && !clockH) || NUMBER_RANGE.test(words)) return false;
  const slashed = words.match(SLASHED);
  if (slashed) {
    // Which number is the day is one reader's to say (`dayFirst`)
    if (!slashes) return false;
    // Without a year it may be a fraction or a ratio ("3/4 cup", "24/7"): only at the title's
    // start or end, or after a word like "on" or "by"
    if (!s.isCertain('year')) {
      if (reading.silent || slashed[0] === '24/7') return false;
      const before = text.slice(0, r.index);
      const after = text.slice(r.index + r.text.length);
      if (before.trim() && after.trim() && !DATE_AHEAD.test(before)) return false;
    }
  }
  return !german || shortDayMeant(r, text, reading, whole);
}

function parseDateWords(text: string, now: Date, locale: Reading, whole = false): Found | null {
  const reading = readingOf(locale);
  // Our own finds are hidden from chrono: it reads "12.10.2027" month first in English, and
  // doesn't read "am 12.10", "the 24th" or "am Wochenende" at all.
  const spoken = clockTimes(text);
  const dot = dotted(text, now) ?? ownDay(text, now, reading, whole);
  const scan = dot
    ? spoken.text.slice(0, dot.index) + '_'.repeat(dot.end - dot.index) + spoken.text.slice(dot.end)
    : spoken.text;
  // Both languages, whatever the app's is; the longest date found wins ("tomorrow 3pm" over the
  // German reader's "3pm"), the app's language a tie. Slashed dates are read by one reader only,
  // the one for the region's order (chrono's British one doesn't read "Dec 24", so it's extra).
  const english: [Chrono, slashes: boolean][] = reading.dayFirst
    ? [
        [en.casual, false],
        [en.GB, true],
      ]
    : [[en.casual, true]];
  const german: [Chrono, slashes: boolean] = [de.casual, false];
  const readers = reading.language === 'de' ? [german, ...english] : [...english, german];
  // "next month" only when no other date is there ("call tomorrow about next month")
  const rank = (r: Result) => (NEXT_PERIOD.test(r.text.trim()) ? 0 : 1);
  const result = readers
    .map(([p, slashes]) =>
      p
        .parse(scan, now, { forwardDate: true })
        .filter((r) => accept(r, scan, p === de.casual, slashes, reading, whole))
        .reduce<Result | undefined>((b, r) => (!b || rank(r) > rank(b) ? r : b), undefined),
    )
    .reduce<Result | undefined>(
      (best, r) =>
        r &&
        (!best ||
          rank(r) > rank(best) ||
          (rank(r) === rank(best) && r.text.length > best.text.length))
          ? r
          : best,
      undefined,
    );
  const dayFound = !!result && (result.start.isCertain('day') || result.start.isCertain('weekday'));
  if (dot && (dot.strong || !dayFound || (result && rank(result) === 0)))
    return dottedDate(
      text,
      dot,
      result && rank(result) ? result : undefined,
      whole,
      spoken.rewritten,
    );
  if (!result) return weekAfterNext(text, now, whole) ?? dayPartAlone(text, now, whole);
  const start = result.start;
  const period = result.text.trim().match(NEXT_PERIOD);
  const day = start.isCertain('day') || start.isCertain('weekday') || !!period;
  let date = localDate(start.date());
  if (period) {
    const year = period[1]!.toLowerCase().startsWith('y') || period[1]!.toLowerCase() === 'jahr';
    date = localDate(new Date(start.get('year')!, year ? 0 : start.get('month')! - 1, 1));
  }
  let from = result.index;
  let end = result.index + result.text.length;
  [from, end] = widen(from, end, spoken.rewritten);
  const today = localDate(now);
  if (start.isCertain('weekday')) {
    // "übernächsten Montag" is a week after the next one, "vergangenen" and "last friday" the
    // one before (chrono reads all of them as the coming one); "kommenden" just belongs to it.
    const lead = text.slice(0, from).match(DAY_LEAD);
    const word = lead?.[1]!.toLowerCase() ?? '';
    if (lead) from = lead.index!;
    if (word.startsWith('über')) date = addDays(date, 7);
    if ((word.startsWith('verg') || PAST_ONE.test(result.text)) && date >= today) {
      date = addDays(date, -7);
    }
  }
  if (day && !start.isCertain('hour')) {
    const weeks = text.slice(end).match(WEEKS_ON);
    if (weeks) {
      date = addDays(date, 7 * (Number(weeks[1]) || 1));
      end += weeks[0].length;
    }
  }
  // "Mo.": the dot is the short day's
  if (GERMAN_SHORT_LAST.test(result.text) && /^\.(?=\s|$)/.test(text.slice(end))) end += 1;
  const clock = start.isCertain('hour') && !period;
  const hour = start.get('hour') ?? 0;
  const minute = start.get('minute') ?? 0;
  let time = clock ? `${pad(hour)}:${pad(minute)}` : null;
  let morning: string | undefined;
  // "call mom at 5" without am/pm: whichever of 5:00 and 17:00 comes next, as Todoist reads it
  // (chrono takes 5 a.m., tomorrow once it's past; review 06#2). A day named keeps chrono's.
  if (
    time &&
    hour >= 1 &&
    hour <= 11 &&
    !start.isCertain('meridiem') &&
    !ZERO_HOUR.test(text.slice(from, end)) &&
    (!day || date === today)
  ) {
    const nowAt = clockAt(now);
    const pm = `${pad(hour + 12)}:${pad(minute)}`;
    if (time <= nowAt && pm > nowAt) [date, time, morning] = [today, pm, time];
  }
  // "tomorrow morning", "morgen früh": the part of the day's time (chrono leaves it open).
  if (!time) {
    const inside = result.text.match(PART_IN);
    const after = inside ? null : text.slice(end).match(PART_AFTER);
    const part = inside?.[1] ?? after?.[1];
    if (part) time = DAY_PARTS[part.toLowerCase()]!;
    if (after) end += after[0].length;
  }
  const title = (text.slice(0, from) + text.slice(end)).replace(/\s+/g, ' ').trim();
  if (whole ? title : !title) return null;
  return {
    title,
    when: { date, time },
    match: text.slice(from, end),
    repeat: null,
    evening: false,
    start: from,
    end,
    day,
    clock,
    ...(morning && { morning }),
  };
}

/** "Zahnarzt übernächste Woche": two weeks from today, as "in 2 Wochen" is */
function weekAfterNext(text: string, now: Date, whole: boolean): Found | null {
  const found = text.match(WEEK_AFTER_NEXT);
  if (!found) return null;
  const [start, end] = [found.index!, found.index! + found[0].length];
  const title = oneLine(text.slice(0, start) + text.slice(end));
  if (whole ? title : !title) return null;
  return {
    title,
    when: { date: addDays(localDate(now), 14), time: null },
    match: found[0],
    repeat: null,
    evening: false,
    start,
    end,
    day: true,
    clock: false,
  };
}

/** A short German day at a find's end */
const GERMAN_SHORT_LAST = /(?<![\p{L}\p{N}])(?:mo|di|mi|do|fr|sa|so)$/iu;

/**
 * A dotted date as the task's date, with the time written right next to it ("12.10. 15 Uhr",
 * "12.10. um 15:30", "15 Uhr am 12.10.") or the part of the day after it ("12.10. abends").
 */
function dottedDate(
  text: string,
  dot: Dotted,
  result: Result | undefined,
  whole: boolean,
  rewritten: [number, number][] = [],
): Found | null {
  let [start, end] = [dot.index, dot.end];
  let time: string | null = null;
  const s = result?.start;
  if (result && s && s.isCertain('hour') && !s.isCertain('day') && !s.isCertain('weekday')) {
    const [rFrom, last] = widen(result.index, result.index + result.text.length, rewritten);
    const between =
      rFrom >= end ? text.slice(end, rFrom) : last <= start ? text.slice(last, start) : null;
    if (between !== null && /^\s*,?\s*$/.test(between)) {
      time = `${pad(s.get('hour') ?? 0)}:${pad(s.get('minute') ?? 0)}`;
      [start, end] = [Math.min(start, rFrom), Math.max(end, last)];
    }
  }
  const clock = time !== null;
  if (!time) {
    const after = text.slice(end).match(PART_AFTER);
    if (after) {
      time = DAY_PARTS[after[1]!.toLowerCase()]!;
      end += after[0].length;
    }
  }
  const title = oneLine(text.slice(0, start) + text.slice(end));
  if (whole ? title : !title) return null;
  return {
    title,
    when: { date: dot.date, time },
    match: text.slice(start, end),
    repeat: null,
    evening: false,
    start,
    end,
    day: true,
    clock,
    ...(dot.range && { stays: true }),
  };
}
