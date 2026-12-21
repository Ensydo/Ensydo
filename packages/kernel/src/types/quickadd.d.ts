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
/** Takes tags, the priority, "~list" and a "{…}" deadline out of the text. */
export declare function parseMarks(
  input: string,
  lists?: ListName[],
  ignore?: string[],
  now?: Date,
  locale?: Reading,
): {
  rest: string;
  tags: string[];
  priority: number;
  listId: string | null;
  deadline: Due | null;
  deadlineSpan: Span | null;
};
/**
 * A note's title as quick add reads it (1Gbh2nbZ):
 * only "#tags" and "~list" come out; dates, "!priority" and a "{fri}" deadline stay words of the
 * title, as a note has none of them.
 */
export declare function parseNoteMarks(
  input: string,
  lists?: ListName[],
  ignore?: string[],
): {
  rest: string;
  tags: string[];
  listId: string | null;
};
/**
 * Reads a start date (`when`) from what's typed into quick add: "dentist friday 3pm" is
 * "dentist", starting Friday at 15:00. Dates are always in the future ("monday" is the next
 * Monday). A month alone ("march") isn't a date, and neither are plain numbers.
 */
export declare function parseQuickAdd(
  input: string,
  now?: Date,
  locale?: Reading,
  lists?: ListName[],
  ignore?: string[],
): QuickAdd;
/**
 * Reads text that is all date, as the When menu's field and the CLI's `--start`/`--repeat` do:
 * "fri 3pm", "every 2 weeks", "tomorrow {next fri}". Null while some of it isn't a date or a
 * repeat ("fri 3pm please"), rather than half of it. The caller says which parts it needs.
 */
export declare function parseWhenText(
  text: string,
  now?: Date,
  locale?: Reading,
): Pick<QuickAdd, 'when' | 'repeat' | 'deadline' | 'evening'> | null;
/**
 * Where in what's typed the words are that set the date, the repeat or the list: [start, end)
 * pairs, for showing them marked in the field. `ignore`: phrases kept as text (see `ignored`).
 */
export declare function dateSpans(
  input: string,
  now?: Date,
  locale?: Reading,
  lists?: ListName[],
  ignore?: string[],
): Span[];
