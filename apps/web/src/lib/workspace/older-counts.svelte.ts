/* eslint-disable svelte/prefer-svelte-reactivity -- built fresh for $state.raw and never mutated; the Set is bookkeeping. */
/**
 * Counts asked for once and kept, by key, until `clear`: how many cold tasks of a space aren't in
 * the view yet (LocalData.olderCount). Reactive: undefined while counting, then the count.
 */
export class OlderCounts {
  #counts = $state.raw<ReadonlyMap<string, number>>(new Map());
  #counting = new Set<string>();

  constructor(
    private readonly count: (key: string) => Promise<number>,
    private readonly onerror: (err: unknown) => void,
  ) {}

  get(key: string): number | undefined {
    const n = this.#counts.get(key);
    if (n === undefined && !this.#counting.has(key)) {
      this.#counting.add(key);
      const asked = this.#counts;
      let stale = false;
      void this.count(key)
        .then((count) => {
          if (this.#counts === asked) this.#counts = new Map([...asked, [key, count]]);
          else stale = true;
        })
        .catch(this.onerror)
        .finally(() => {
          this.#counting.delete(key);
          // Cleared while counting: counted again. Whoever read it meanwhile got undefined (this
          // count was still running) and waits for a count nobody would ask for: Search's "Show
          // completed too" never came back (e2e cold.spec under load).
          if (stale) this.get(key);
        });
    }
    return n;
  }

  /** Cold records changed: every count is asked again. */
  clear() {
    this.#counts = new Map();
  }
}
