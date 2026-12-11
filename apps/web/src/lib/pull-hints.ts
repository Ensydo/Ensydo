import { peekPull } from './pull-search';

/**
 * How a person learns the pull down to search (iaCy6q3W; lib/pull-search.ts is the
 * gesture): a list opening shows the pull for a moment (the "peek"), at most `PEEKS` times on this
 * device, once per list in a session; pulling to search once means it's learned (no more peeks).
 */
const KEY = 'ensydo:pull-peeks';
export const PEEKS = 3;

const read = () => {
  try {
    return Number(localStorage.getItem(KEY) ?? 0) || 0;
  } catch {
    return PEEKS;
  }
};
const write = (v: number) => {
  try {
    localStorage.setItem(KEY, String(v));
  } catch {
    // Not kept: shown again next time.
  }
};

class PullHints {
  /** Lists that peeked this session */
  #peeked = new Set<string>();

  /** The pull opened the search: learned */
  pulled() {
    write(PEEKS);
  }

  /** A list opened and settled: it peeks, if still due */
  opened(list: string) {
    const shown = read();
    if (shown >= PEEKS || this.#peeked.has(list)) return;
    if (!peekPull()) return;
    this.#peeked.add(list);
    write(shown + 1);
  }
}

export const pullHints = new PullHints();
