import { describe, expect, it } from 'vitest';
import de from '../../messages/de.json';
import en from '../../messages/en.json';

/**
 * A count before a plural noun needs the message's plural variants (`countPlural=one` …), or it
 * reads "1 tasks", "1 comments" (eCzIJd9X). Plain texts that count so are listed
 * here only when their count is never 1, with where that's so.
 */
const NEVER_ONE: Record<string, string> = {
  about_licenses_count: "the app's packages (hundreds)",
  icons_search_n: 'an icon set (hundreds)',
  invite_banner_many: 'InvitationBanner: one invitation has its own text',
  activity_assigned_many: 'summarize(): two or more events',
  activity_added_many: 'summarize(): two or more events',
  activity_completed_many: 'summarize(): two or more events',
  activity_many: 'summarize(): two or more events',
  activity_away: 'activity_away_one for one',
  own_title_many: 'own-edits.ts: the device alone for one',
  goal_label_count: 'goalLabel(): goal_label_daily for once a day',
  notif_asked_times: 'reminder-text.ts: notif_asked_twice for the second, nothing for the first',
  rk_count: 'RecoveryKeyInput: "characters" counts {total}, the key\'s 32',
};

/**
 * "{count} tasks", "{lists} new lists", "{count} times": a number's placeholder, then a plural
 * word (not "{name} has", "{min} characters": a name, or a minimum that's never 1)
 */
const COUNTED =
  /\{(?:count|n|lists|tasks|items|files|total|unread|done)\} (?:new )?[a-z]+(?:s|ies)\b/i;

const plain = (catalog: object) =>
  Object.entries(catalog).filter(([k, v]) => k !== '$schema' && typeof v === 'string') as [
    string,
    string,
  ][];

describe('plural forms', () => {
  it('every English text with a count before a plural noun has variants', () => {
    const missing = plain(en)
      .filter(([key, text]) => COUNTED.test(text) && !(key in NEVER_ONE))
      .map(([key, text]) => `${key}: ${text}`);
    expect(missing).toEqual([]);
  });

  it('German has variants wherever English does', () => {
    const variants = Object.keys(en).filter((k) =>
      Array.isArray((en as Record<string, unknown>)[k]),
    );
    const plainDe = new Set(plain(de).map(([k]) => k));
    expect(variants.filter((k) => plainDe.has(k))).toEqual([]);
  });

  it('lists only texts that still count so', () => {
    const texts = Object.fromEntries(plain(en));
    for (const key of Object.keys(NEVER_ONE)) expect(texts[key], key).toMatch(COUNTED);
  });

  it('catches the texts it was written for', () => {
    expect(COUNTED.test('Tag removed from {count} tasks')).toBe(true);
    expect(COUNTED.test('Imported: {lists} new lists, {tasks} tasks.')).toBe(true);
    expect(COUNTED.test('{count} times a week')).toBe(true);
    expect(COUNTED.test('{count} entries')).toBe(true);
    expect(COUNTED.test('{count} selected')).toBe(false);
    expect(COUNTED.test('Comments ({count})')).toBe(false);
  });
});
