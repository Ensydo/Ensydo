import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// The related tasks both searches show (RelatedByMeaning): asked a moment after typing stops,
// only for the text still typed. Svelte's client build (vitest project
// `client`), so its effect follows the field as in the app.

const t = vi.hoisted(() => ({
  asked: [] as string[],
  /** Answers held back until released, by text */
  held: new Map<string, () => void>(),
  searchable: true,
  /** The texts' key the hits were indexed from */
  key: '',
}));
vi.mock('./meaning.svelte', () => ({
  meaning: {
    get searchable() {
      return t.searchable;
    },
    search: (text: string) => {
      t.asked.push(text);
      return new Promise((resolve) =>
        t.held.set(text, () =>
          resolve(
            ['', '2', '3', '4', '5', '6', '7', '8']
              .slice(0, text === 'many' ? 8 : 1)
              .map((n) => ({ id: `near${n}:${text}`, score: 0.9, row: 0, key: t.key })),
          ),
        ),
      );
    },
  },
}));
const { RelatedByMeaning } = await import('./related.svelte');
const { MEANING_RULES } = await import('./rules');
const { textsOf } = await import('./chunks');
const RELATED_PAUSE_MS = MEANING_RULES.pause;

/** A search field and the related tasks following it */
function field() {
  let query = $state<string | null>(null);
  const related = new RelatedByMeaning(() => query);
  return {
    type(q: string | null) {
      query = q;
      flushSync();
    },
    ids: (text: string) => related.idsFor(text),
    related,
    stop: related.stop,
  };
}

/** Lets the import and the answers' promises run */
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

let f: ReturnType<typeof field>;
beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(t, { asked: [], held: new Map(), searchable: true });
  f = field();
});
afterEach(() => {
  f.stop();
  vi.useRealTimers();
});

it('asks once typing pauses, for the last text only', async () => {
  f.type('mil');
  await settle(RELATED_PAUSE_MS - 50);
  f.type('milk');
  await settle(RELATED_PAUSE_MS - 50);
  expect(t.asked).toEqual([]);
  await settle(100);
  expect(t.asked).toEqual(['milk']);
  t.held.get('milk')!();
  await settle();
  expect(f.ids('milk')).toEqual(['near:milk']);
  // Not for other text, though the same once trimmed
  expect(f.ids('milk ')).toEqual(['near:milk']);
  expect(f.ids('milch')).toEqual([]);
});

it('drops an answer for text that is no longer typed', async () => {
  f.type('milk');
  await settle(RELATED_PAUSE_MS);
  f.type('dentist');
  t.held.get('milk')!();
  await settle();
  expect(f.ids('milk')).toEqual([]);
  expect(f.ids('dentist')).toEqual([]);
  await settle(RELATED_PAUSE_MS);
  t.held.get('dentist')!();
  await settle();
  expect(f.ids('dentist')).toEqual(['near:dentist']);
});

it('asks nothing for under three letters or a closed search', async () => {
  f.type('mi');
  await settle(RELATED_PAUSE_MS);
  f.type(null);
  await settle(RELATED_PAUSE_MS);
  expect(t.asked).toEqual([]);
});

it('forgets what it found when the search closes', async () => {
  f.type('milk');
  await settle(RELATED_PAUSE_MS);
  t.held.get('milk')!();
  await settle();
  f.type(null);
  expect(f.ids('milk')).toEqual([]);
});

it('gives the rows to add after the shown ones, and stops following the field', async () => {
  f.type('milk');
  await settle(RELATED_PAUSE_MS);
  t.held.get('milk')!();
  await settle();
  const get = (id: string) => ({ id });
  expect(f.related.rowsAfter('milk', [], get, () => true, 5)).toEqual([{ id: 'near:milk' }]);
  expect(f.related.rowsAfter('milk', ['near:milk'], get, () => true, 5)).toEqual([]);
  expect(f.related.rowsAfter('milch', [], get, () => true, 5)).toEqual([]);

  f.stop();
  f.type('dentist');
  await settle(RELATED_PAUSE_MS);
  expect(t.asked).toEqual(['milk']);
});

it('holds the list until the related tasks are in, or the hold runs out (ult3oach)', async () => {
  await settle();
  expect(f.related.settled('mi')).toBe(true);
  f.type('milk');
  expect(f.related.settled('milk')).toBe(false);
  await settle(RELATED_PAUSE_MS);
  t.held.get('milk')!();
  await settle();
  expect(f.related.settled('milk')).toBe(true);
  // The answer doesn't come in time: the list shows without it
  f.type('dentist');
  expect(f.related.settled('dentist')).toBe(false);
  await settle(MEANING_RULES.hold - 1);
  expect(f.related.settled('dentist')).toBe(false);
  await settle(1);
  expect(f.related.settled('dentist')).toBe(true);
  // Under three letters nothing is asked: shown at once
  f.type('fl');
  expect(f.related.settled('fl')).toBe(true);
  // Nothing to wait for while search by meaning can't search (off, no model yet)
  t.searchable = false;
  f.type('flowers');
  expect(f.related.settled('flowers')).toBe(true);
});

it('adds fewer related rows next to the words’ rows than alone', async () => {
  const { withWords, alone } = MEANING_RULES;
  f.type('many');
  await settle(RELATED_PAUSE_MS);
  t.held.get('many')!();
  await settle();
  const near = (shown: string[], extra = 5) =>
    f.related.rowsAfter(
      'many',
      shown,
      (id) => ({ id }),
      () => true,
      extra,
    ).length;
  expect(withWords).toBeLessThan(alone);
  expect(near([], 10)).toBe(alone);
  expect(near([], 1)).toBe(1);
  expect(near(['a'], 10)).toBe(withWords);
  // However many the words found
  expect(near(['a', 'b', 'c', 'd', 'e'], 10)).toBe(withWords);
});

it('says what a related task matched by', async () => {
  const task = {
    id: 'near:milk',
    title: 'Shopping',
    body: '',
    checklist: [],
    comments: [],
    attachments: [],
  };
  t.key = textsOf(task as never).key;
  f.type('milk');
  await settle(RELATED_PAUSE_MS);
  t.held.get('milk')!();
  await settle();
  expect(f.related.why('milk', task as never)).toEqual({
    kind: 'title',
    text: 'Shopping',
    score: 0.9,
  });
  expect(f.related.why('milch', task as never)).toBeNull();
  expect(f.related.why('milk', { ...task, id: 'other' } as never)).toBeNull();
  // Changed since it was indexed: its row may be another piece now, so no reason is given
  expect(f.related.why('milk', { ...task, body: 'Oat milk, bread' } as never)).toBeNull();
});

it('holds again for a text whose hold ran out before', async () => {
  await settle();
  f.type('milk');
  await settle(MEANING_RULES.hold);
  expect(f.related.settled('milk')).toBe(true);
  f.type('milky');
  f.type('milk');
  expect(f.related.settled('milk')).toBe(false);
});
