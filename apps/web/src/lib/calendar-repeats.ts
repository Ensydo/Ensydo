import { advance, type RepeatRule } from '@ensydo/kernel';

/**
 * The days a repeating task comes back on after `date`, from `from` up to `to` (exclusive): drawn
 * ahead in the calendar as dashed ghosts. Each step is core's `advance`, as if each occurrence
 * were done on its day (what completing it does), so the ghosts keep to the series: monthly from
 * Jan 31 goes Feb 28, Mar 31, Apr 30, not Mar 28. None for a rule that repeats from the day it's
 * done (that day isn't known yet); a pause, `until` and `left` (the current one counts) end it.
 */
export function repeatsAhead(date: string, rule: RepeatRule, from: string, to: string): string[] {
  if (rule.from === 'done') return [];
  const out: string[] = [];
  let at = { date, repeat: rule };
  // A year of daily ones at most: enough for any range the calendar shows.
  for (let i = 0; i < 400; i++) {
    const next = advance(at.date, at.repeat, at.date);
    if (!next || next.date >= to) break;
    if (next.date >= from) out.push(next.date);
    at = next;
  }
  return out;
}
