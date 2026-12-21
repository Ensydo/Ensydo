import type { HistoryEvent } from '@ensydo/kernel';
import { dayOf, RUN_GAP } from './history.js';

/**
 * Updates and History as cards (vdCQhbAj): one card per task (or
 * list) per day, with everything anyone did to it that day under it, so a task's title shows once
 * and what happened to it reads together. The feed keeps its order whatever has been seen: new
 * lines only carry a dot, and For you draws a line where the seen ones start.
 */

/** A card: one task's (or list's) events on one day, newest first */
export interface FeedCard {
  /** The task (or list) and the day: stays as events join it, older or newer */
  key: string;
  /** Local day, "YYYY-MM-DD" */
  day: string;
  item: string;
  on?: 'list';
  events: HistoryEvent[];
}

/**
 * Events (newest first) as cards, newest first: a card sits where its newest event is, and every
 * other event of that task on that day joins it. Its key is the task and the day, so a card keeps
 * its identity when more events load or a new one joins it.
 */
export function feedCards(events: HistoryEvent[]): FeedCard[] {
  const cards: FeedCard[] = [];
  const byKey = new Map<string, FeedCard>();
  for (const e of events) {
    const day = dayOf(e.at);
    const id = `${day}|${e.on ?? 'task'}|${e.item}`;
    const card = byKey.get(id);
    if (card) card.events.push(e);
    else {
      const c: FeedCard = { key: id, day, item: e.item, events: [e] };
      if (e.on) c.on = e.on;
      byKey.set(id, c);
      cards.push(c);
    }
  }
  return cards;
}

/**
 * A line of a card: one person's events right after each other (newest first), come the same way
 * (`via`: an AI app's run is a line of its own)
 */
export interface CardLine {
  key: string;
  by: string | null;
  events: HistoryEvent[];
  /** New to the user (For you): every event of the line is */
  fresh: boolean;
}

/**
 * A card's events as lines: the same person's events right after each other, within an hour,
 * share one line ("Moved to Doing, commented"), unless one is new and the other isn't. A comment
 * ends a line, so each comment gets its own quote.
 */
export function cardLines(
  events: HistoryEvent[],
  fresh: (e: HistoryEvent) => boolean = () => false,
): CardLine[] {
  const lines: CardLine[] = [];
  for (const e of events) {
    const f = fresh(e);
    const line = lines.at(-1);
    const last = line?.events.at(-1);
    if (
      line &&
      last &&
      e.by &&
      e.by === line.by &&
      e.via === last.via &&
      line.fresh === f &&
      e.kind !== 'comment' &&
      last.at - e.at <= RUN_GAP
    )
      line.events.push(e);
    else lines.push({ key: e.key, by: e.by, events: [e], fresh: f });
  }
  return lines;
}

/**
 * Where For you's "Seen up to here" goes: right after the last card with something new, when
 * seen ones follow it. -1: no line (all new, or nothing new).
 */
export function seenLineAt(cards: FeedCard[], fresh: (e: HistoryEvent) => boolean): number {
  const last = cards.findLastIndex((c) => c.events.some(fresh));
  return last >= 0 && last < cards.length - 1 ? last + 1 : -1;
}
