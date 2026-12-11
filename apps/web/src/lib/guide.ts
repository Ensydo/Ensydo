import type { HabitOften } from '@ensydo/core';

/**
 * The guide for someone new (X6hx668Y, 2026-11-29): the first minutes and the first week as one
 * thread, with Get started as its home. Pure logic here; the state is in guide.svelte.ts, the
 * bubble in GuideBubble.svelte, and the whole flow is drawn on /dev/onboarding.
 *
 * Minute 1 is seven beats, each one short bubble on the real screen that goes as soon as it's
 * done. Five on their own first task: add (the empty Inbox with examples, then Save), open, its
 * date button, its ⋯ menu, finish; then two in Browse (the sidebar's switch on desktop): Routines
 * and Calendar (round 6: the user asked for them after the task beats, each pointed at). Skip ends the guide for good, on every device (`started.done.guide`); Get started takes
 * over after it. Week 1 brings at most one offer a day, each when the person's own tasks call for
 * it (a third timed task, a daily repeat, a list's second section, a full Inbox), each once.
 */
export const BEATS = ['add', 'open', 'when', 'more', 'finish', 'routines', 'calendar'] as const;
export type Beat = (typeof BEATS)[number];

export interface GuideState {
  beat: Beat;
  /** The task the guide is about: the first one added while it runs */
  taskId: string | null;
  /** Started again from Settings › Help (its end leaves Get started as it was) */
  again?: boolean;
  /** The task it was about before that was trashed: Undo of the trash takes the guide back to it */
  lost?: string;
}

export type GuideEvent =
  | { type: 'added'; id: string }
  | { type: 'opened'; id: string }
  /** Its card closed; `saw`: the When bubble was on screen (closed before it showed: When waits) */
  | { type: 'closed'; saw?: boolean }
  /** Got it on the bubble, or a tap on what it points at; `beat`: the one it answers (a tap that
   * also closed the open task moved on already) */
  | { type: 'ok'; beat?: Beat }
  /** A tap on Routines or Calendar themselves: they're off to look, the guide is done */
  | { type: 'went' }
  | { type: 'completed'; id: string }
  | { type: 'skip' };

/** The next state after `ev`, or null: the guide is over */
export function step(s: GuideState, ev: GuideEvent): GuideState | null {
  if (ev.type === 'skip') return null;
  if (ev.type === 'ok' && ev.beat && ev.beat !== s.beat) return s;
  // Their task ticked off, whenever: on to what's beyond the task (Routines, Calendar).
  if (ev.type === 'completed')
    return ev.id === s.taskId && TASK_BEATS.has(s.beat) ? { ...s, beat: 'routines' } : s;
  switch (s.beat) {
    case 'add':
      return ev.type === 'added' ? { ...s, beat: 'open', taskId: ev.id, lost: undefined } : s;
    case 'open':
      return ev.type === 'opened' && ev.id === s.taskId ? { ...s, beat: 'when' } : s;
    case 'when':
      // (Closed after its date button was seen: the ⋯ menu needs the open task, so on to finish.)
      if (ev.type === 'ok') return { ...s, beat: 'more' };
      return ev.type === 'closed' && ev.saw ? { ...s, beat: 'finish' } : s;
    case 'more':
      return ev.type === 'ok' || ev.type === 'closed' ? { ...s, beat: 'finish' } : s;
    case 'finish':
      return ev.type === 'ok' ? { ...s, beat: 'routines' } : s;
    case 'routines':
      if (ev.type === 'went') return null;
      return ev.type === 'ok' ? { ...s, beat: 'calendar' } : s;
    case 'calendar':
      return ev.type === 'ok' || ev.type === 'went' ? null : s;
  }
}

/** The beats about their own task (ticking it off ends these, whichever is on) */
const TASK_BEATS = new Set<Beat>(['open', 'when', 'more', 'finish']);
/** The beat is about their own task (its loss takes the guide back to adding one) */
export const aboutTask = (b: Beat) => TASK_BEATS.has(b);

/**
 * A state kept on this device, as read back: null unless its beat is one there is now (a beat of
 * an older version, like round 5's "where", would stall the guide).
 */
export function kept(raw: unknown): GuideState | null {
  const s = raw as Partial<GuideState> | null;
  return s && BEATS.includes(s.beat as Beat) ? ({ taskId: null, ...s } as GuideState) : null;
}

/** "2 of 7": where the beat is in minute 1 */
export function beatNumber(b: Beat): number {
  return BEATS.indexOf(b) + 1;
}

/** The week-1 offers, in the order they're looked at */
export const OFFERS = ['calendar', 'routine', 'board', 'lists'] as const;
export type OfferId = (typeof OFFERS)[number];

/** Timed tasks it takes before Calendar is offered */
export const CALENDAR_TIMED = 3;
/** Offers come for this long after minute 1 ended ("week 1") */
export const OFFER_DAYS = 7;
/** Open Inbox tasks it takes before lists are offered (with no list of their own yet) */
export const LISTS_INBOX = 10;

/** A task as the offers see it */
export interface OfferTask {
  id: string;
  listId: string;
  done: boolean;
  /** Has a time of day (or a duration) */
  timed: boolean;
  repeat: { freq: string; interval: number; days?: number[] | null } | null;
}

export interface OfferFacts {
  tasks: OfferTask[];
  inboxId: string | null;
  /** Lists the person made (not the Inbox, not the Tour's) */
  ownLists: number;
  /** The list on screen: its sections, and whether it's shown as a board already */
  shown: { id: string; sections: number; board: boolean; own: boolean } | null;
  /** Lists of the Tour: their tasks don't count */
  tourLists: Set<string>;
}

/** Repeats daily, or on three or more days a week: something to keep a streak for */
export function routineLike(r: OfferTask['repeat']): boolean {
  if (!r) return false;
  if (r.freq === 'daily') return r.interval === 1;
  return r.freq === 'weekly' && r.interval === 1 && (r.days?.length ?? 0) >= 3;
}

/** How a routine-like repeat becomes a routine's "how often" */
export function oftenFor(r: NonNullable<OfferTask['repeat']>): HabitOften {
  return r.freq === 'weekly' && r.days?.length
    ? { type: 'times', per: 'day', count: 1, days: [...r.days].sort((a, b) => a - b) }
    : { type: 'times', per: 'day', count: 1 };
}

export interface Offer {
  id: OfferId;
  /** The task it's about (routine) */
  taskId?: string;
}

/** The first offer due now that wasn't made before (`seen`), or null */
export function offerDue(f: OfferFacts, seen: (id: OfferId) => boolean): Offer | null {
  const own = f.tasks.filter((t) => !f.tourLists.has(t.listId));
  for (const id of OFFERS) {
    if (seen(id)) continue;
    switch (id) {
      case 'calendar':
        if (own.filter((t) => t.timed && !t.done).length >= CALENDAR_TIMED) return { id };
        break;
      case 'routine': {
        const t = own.find((t) => !t.done && routineLike(t.repeat));
        if (t) return { id, taskId: t.id };
        break;
      }
      case 'board':
        if (f.shown && f.shown.own && !f.shown.board && f.shown.sections >= 2) return { id };
        break;
      case 'lists':
        if (
          f.ownLists === 0 &&
          own.filter((t) => t.listId === f.inboxId && !t.done).length >= LISTS_INBOX
        )
          return { id };
        break;
    }
  }
  return null;
}
