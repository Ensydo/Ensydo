/**
 * A set whose `has(key)` wakes only what read that key (jdiErjNs). Svelte's SvelteSet makes a
 * signal per key only for keys in it: `has` of a key it doesn't hold reads the whole set's
 * version, so every row asking "am I checked off / picked / open?" woke on any change to it, and
 * a list of 300 rows did 300 rows' work to light one.
 *
 * Here every key asked about gets its own signal, made outside the reaction that asks (a signal
 * made inside a reaction isn't tracked by it: Svelte takes it for that reaction's own state).
 * Iterating and `size` still read the whole set; `empty` changes only when it becomes (non-)empty.
 */
class Flag {
  v: boolean;
  constructor(v: boolean) {
    this.v = $state(v);
  }
}

export class KeyedSet<T> implements Iterable<T> {
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- the values; read through the signals below
  readonly #set = new Set<T>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping: each key's own signal
  readonly #flags = new Map<T, Flag>();
  #n = 0;
  #version = $state(0);
  #empty = $state(true);
  /** `#empty` as last written (read without tracking it) */
  #wasEmpty = true;

  constructor(values?: Iterable<T>) {
    for (const v of values ?? []) this.#set.add(v);
    this.#empty = this.#wasEmpty = this.#set.size === 0;
  }

  #flag(key: T): Flag {
    let f = this.#flags.get(key);
    if (!f) {
      // (Made in a root of its own, so the reaction asking tracks it.)
      $effect.root(() => {
        f = new Flag(this.#set.has(key));
      })();
      this.#flags.set(key, f!);
    }
    return f!;
  }

  #changed() {
    this.#version = ++this.#n;
    if (this.#wasEmpty !== (this.#set.size === 0)) this.#empty = this.#wasEmpty = !this.#wasEmpty;
  }

  has(key: T): boolean {
    // (Asked outside a reaction, an event handler or a loop over rows: no signal needed.)
    if (!$effect.tracking()) return this.#set.has(key);
    return this.#flag(key).v;
  }

  add(key: T): this {
    if (this.#set.has(key)) return this;
    this.#set.add(key);
    const f = this.#flags.get(key);
    if (f) f.v = true;
    this.#changed();
    return this;
  }

  delete(key: T): boolean {
    if (!this.#set.delete(key)) return false;
    const f = this.#flags.get(key);
    if (f) f.v = false;
    this.#changed();
    return true;
  }

  clear() {
    if (!this.#set.size) return;
    for (const k of this.#set) {
      const f = this.#flags.get(k);
      if (f) f.v = false;
    }
    this.#set.clear();
    this.#changed();
  }

  /** Whether it holds nothing: wakes its readers only when that changes, not on every change */
  get empty(): boolean {
    return this.#empty;
  }

  get size(): number {
    void this.#version;
    return this.#set.size;
  }

  values(): SetIterator<T> {
    void this.#version;
    return this.#set.values();
  }

  [Symbol.iterator](): SetIterator<T> {
    return this.values();
  }

  forEach(fn: (value: T) => void) {
    for (const v of this.values()) fn(v);
  }
}
