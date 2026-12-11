/** Resolves once the frame after this moment is on its way: what's changed by now is drawn first. */
export const afterPaint = () =>
  new Promise<void>((resolve) =>
    // (A function of ours as the timer, here and at the app's other waits: a long frame's script
    // entry then has a bundle position for what ran after it, where `resolve` itself, native, had
    // none; the names show in dev builds only, the minifier drops them. Perf A, xa2buxQK)
    requestAnimationFrame(() =>
      setTimeout(function afterPaintTimer() {
        resolve();
      }, 0),
    ),
  );

/**
 * How many rows to build, growing after the first frame: `first` at once, then `step` more per
 * frame until `total`. Rows appended to a long list each lay it out again: keep steps few.
 */
export class Gradually {
  limit = $state(Infinity);
  #run = 0;
  #first: number;
  #step: number;

  constructor(first: number, step: number) {
    this.#first = first;
    this.#step = step;
  }

  /** Starts over (a new view): `total` rows in the end */
  start(total: number) {
    const run = ++this.#run;
    if (total <= this.#first) {
      this.limit = Infinity;
      return;
    }
    this.limit = this.#first;
    const grow = async () => {
      await afterPaint();
      if (run !== this.#run) return;
      this.limit += this.#step;
      if (this.limit < total) void grow();
      else this.limit = Infinity;
    };
    void grow();
  }

  stop() {
    this.#run++;
  }
}
