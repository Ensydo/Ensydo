/** Seeded choices (mulberry32): the same seed makes the same ones */
export class Random {
  #a: number;
  constructor(seed: number) {
    this.#a = seed >>> 0;
  }
  next() {
    this.#a = (this.#a + 0x6d2b79f5) | 0;
    let t = Math.imul(this.#a ^ (this.#a >>> 15), 1 | this.#a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  below = (n: number) => Math.floor(this.next() * n);
  chance = (p: number) => this.next() < p;
  one = <T>(of: readonly T[]): T => {
    if (!of.length) throw new Error('nothing to choose from');
    return of[this.below(of.length)]!;
  };
  oneOf = <T>(of: readonly T[]): T | null => (of.length ? this.one(of) : null);
  /** One of `of`'s names, each as often as its number says */
  weighted = <K extends string>(of: Record<K, number>): K => {
    const all = Object.entries(of) as [K, number][];
    let at = this.next() * all.reduce((sum, [, n]) => sum + n, 0);
    for (const [name, n] of all) if ((at -= n) < 0) return name;
    return all.at(-1)![0];
  };
  /** Another one of its own, so that devices running at once don't take each other's numbers */
  fork = () => new Random(this.below(2 ** 32));
}

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
