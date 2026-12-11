import { PersistedState } from 'runed';

/**
 * A calendar range on this device, as two layers (3unLT5wV): the one picked last (a view menu,
 * a key, the phone bar's Tools card), kept across visits and Month on the first start
 * (vIohy5ee), and the one shown now. Going into a day (a day tapped in Month, "+3 more", placing
 * a task, Back) only changes what shows for this visit: the next visit opens on the pick again,
 * so drilling into a day never makes Day the calendar's default.
 */
export class CalendarRangeChoice<T extends string> {
  #picked: PersistedState<T>;
  #shown = $state<T | null>(null);

  /** `window`: where it's stored (tests give their own; the browser's by default) */
  constructor(key: string, ranges: readonly T[], first: T, window?: typeof globalThis & Window) {
    this.#picked = new PersistedState<T>(key, first, {
      ...(window ? { window } : {}),
      serializer: {
        serialize: JSON.stringify,
        deserialize: (raw) => {
          const v = JSON.parse(raw) as T;
          return ranges.includes(v) ? v : first;
        },
      },
    });
  }
  /** What shows */
  get current(): T {
    return this.#shown ?? this.#picked.current;
  }
  /** Picked: shows, and the calendar opens on it from now on */
  set current(v: T) {
    this.#shown = null;
    this.#picked.current = v;
  }
  /** The range picked last (what the calendar opens on) */
  get picked(): T {
    return this.#picked.current;
  }
  /** Shown for this visit only */
  show(v: T) {
    this.#shown = v === this.#picked.current ? null : v;
  }
  /** A new visit: back on the range picked */
  reset() {
    this.#shown = null;
  }
}
