/**
 * A state machine for a surface that moves (docs/decisions/one-motion-runtime.md,
 * point 6): a card, a sheet, a menu. Side effects (light a row, scroll it into view, focus, keep a
 * draft) run when the machine enters a state, never on an animation's end event: an animation
 * that doesn't play (reduced motion, a hidden tab, one taken over) can't skip them.
 *
 * A motion state (opening, closing) names the motion it plays and the event its end sends. With
 * reduced motion the same motion plays with duration 0: the same states, the same effects, in the
 * same order.
 */

export interface MotionStep<E extends string> {
  /** Plays the motion; resolves true when it ended, false when it was taken over */
  play(): Promise<boolean>;
  /** Sent when it ended */
  done: E;
}

export interface StateDef<S extends string, E extends string> {
  on?: Partial<Record<E, S>>;
  /** Runs on entering the state (with the state it came from) */
  enter?: (from: S) => void;
  /** The motion this state plays */
  motion?: () => MotionStep<E>;
}

export interface Machine<S extends string, E extends string> {
  readonly state: S;
  /**
   * Counts the changes (entering the state it's in again counts too): an async step that noted it
   * as it began knows, after an await, whether something else took over meanwhile
   */
  readonly entry: number;
  /** Sends an event; returns whether it changed the state */
  send(event: E): boolean;
  /** Called after every change */
  subscribe(fn: (state: S, from: S, event: E) => void): () => void;
  /** Resolves when the machine is in `state` (at once if it is) */
  when(state: S): Promise<void>;
}

export function machine<S extends string, E extends string>(
  initial: S,
  states: Record<S, StateDef<S, E>>,
): Machine<S, E> {
  let state = initial;
  /** Counts entries, so a motion's end that comes after the machine moved on is dropped */
  let entry = 0;
  const subs = new Set<(state: S, from: S, event: E) => void>();
  const waits = new Map<S, (() => void)[]>();

  const m: Machine<S, E> = {
    get state() {
      return state;
    },
    get entry() {
      return entry;
    },
    send(event) {
      const to = states[state].on?.[event];
      if (to === undefined) return false;
      const from = state;
      state = to;
      const mine = ++entry;
      const def = states[to];
      def.enter?.(from);
      for (const fn of subs) fn(to, from, event);
      for (const w of waits.get(to)?.splice(0) ?? []) w();
      const step = def.motion?.();
      if (step)
        void step.play().then((ended) => {
          if (ended && entry === mine) m.send(step.done);
        });
      return true;
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    when(s) {
      if (state === s) return Promise.resolve();
      return new Promise((res) => {
        const list = waits.get(s) ?? [];
        list.push(res);
        waits.set(s, list);
      });
    },
  };
  return m;
}
