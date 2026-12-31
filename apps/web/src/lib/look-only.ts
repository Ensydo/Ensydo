import type { LookOnly } from '@ensydo/kernel';
import type { Notice } from './feedback.svelte';
import { getLocale, m } from './i18n';

/** What isn't kept of someone's changes, by the type of the record, in the order it's said */
const LOST: [type: string, say: () => string][] = [
  ['habit', m.look_only_routines],
  ['habitLog', m.look_only_checkins],
  ['section', m.look_only_sections],
  ['list', m.look_only_list],
];

/**
 * The banner that says what became of changes that couldn't go out, as their list can only be
 * looked at (TZUZD20X): what's in Drafts, what isn't kept, what's back where it was. It stays
 * until it's closed (`told`), over a restart too.
 */
export function lookOnlyNotice(
  { spaceId, kept, lost, back }: LookOnly,
  list: string,
  { told, show }: { told: () => unknown; show: () => unknown },
): Notice {
  const types = new Set(Object.values(lost));
  const names = LOST.filter(([type]) => types.delete(type)).map(([, say]) => say());
  if (types.size) names.push(m.look_only_other());
  const what = new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(names);
  const detail = [
    kept.length && m.look_only_kept({ count: kept.length }),
    names.length && m.look_only_lost({ what }),
    back && m.look_only_back(),
  ].filter(Boolean);
  const drafts = () => {
    void told();
    return show();
  };
  return {
    key: `look-only:${spaceId}`,
    // Nothing went wrong to tell us about.
    account: true,
    message: m.look_only_now({ list }),
    detail: detail.join(' '),
    more: kept.length ? [{ label: m.look_only_show(), run: drafts }] : [],
    onclose: () => void told(),
  };
}
