import type { CalendarOccurrence, ParsedCalendar } from '@ensydo/kernel/calendar';

/**
 * A parsed calendar on its way out of the worker. An event's occurrences hold the same strings,
 * and postMessage copies a string for every object that has it (arrays and objects it copies
 * once): the texts go as one list, and the occurrences say which of them they have.
 */
const TEXTS = ['uid', 'title', 'location', 'description', 'url', 'joinUrl'] as const;
type Text = (typeof TEXTS)[number];
type PackedOccurrence = Omit<CalendarOccurrence, Text> & Record<Text, number>;

export interface PackedCalendar extends Omit<ParsedCalendar, 'occurrences'> {
  texts: (string | null)[];
  occurrences: PackedOccurrence[];
}

export function pack(parsed: ParsedCalendar): PackedCalendar {
  const texts: (string | null)[] = [];
  const places = new Map<string | null, number>();
  const place = (text: string | null) => {
    let at = places.get(text);
    if (at === undefined) {
      places.set(text, (at = texts.length));
      texts.push(text);
    }
    return at;
  };
  const occurrences = parsed.occurrences.map((o) => {
    const packed = { ...o } as unknown as PackedOccurrence;
    for (const name of TEXTS) packed[name] = place(o[name]);
    return packed;
  });
  return { ...parsed, texts, occurrences };
}

/** What `pack` was given. It writes into `packed`'s occurrences: at most 5,000, on the main thread. */
export function unpack({ texts, ...packed }: PackedCalendar): ParsedCalendar {
  for (const o of packed.occurrences)
    for (const name of TEXTS)
      (o as unknown as Record<Text, string | null>)[name] = texts[o[name]] ?? null;
  return packed as unknown as ParsedCalendar;
}
