import type { TransitionConfig } from 'svelte/transition';
import { slowed } from './animation-speed';

/**
 * Names for the app's animations, and the time their per-frame code takes, for the frame
 * telemetry (telemetry-frames.ts): an animation it sees starting on an element is reported under
 * the name given here (otherwise under a name made from the element). Cheap enough to be always
 * on; nothing is sent unless telemetry is.
 */
export type MotionRecord = {
  label: string;
  /** Frames the transition's `tick` ran, its time in all of them and in the slowest */
  ticks: number;
  tickMs: number;
  tickMaxMs: number;
};

const records = new WeakMap<Element, MotionRecord>();

/** The record of the animation last named on `el` */
export const motionRecord = (el: Element) => records.get(el);

/** Names what's about to animate on `node` (a Web Animation, a CSS transition or animation). */
export function labelMotion(node: Element, label: string): MotionRecord {
  const record = { label, ticks: 0, tickMs: 0, tickMaxMs: 0 };
  records.set(node, record);
  return record;
}

/** Until when one of the app's named transitions runs (performance.now() time) */
let busyUntil = 0;
/**
 * How long the app's own transitions still run, in ms: work that can wait a moment (reading the
 * database again after a change) waits for them, rather than taking frames from them.
 */
export const motionBusyFor = () => Math.max(0, busyUntil - performance.now());

/** A Svelte transition, named, with the time its `tick` takes on each frame measured. */
export function labeled<T extends TransitionConfig>(node: Element, label: string, config: T): T {
  if (!config.duration) return config;
  const end = performance.now() + slowed((config.delay ?? 0) + config.duration);
  if (end > busyUntil) busyUntil = end;
  const record = labelMotion(node, label);
  const tick = config.tick;
  if (!tick) return config;
  return {
    ...config,
    tick: (t: number, u: number) => {
      const start = performance.now();
      tick(t, u);
      const ms = performance.now() - start;
      record.ticks++;
      record.tickMs += ms;
      if (ms > record.tickMaxMs) record.tickMaxMs = ms;
    },
  };
}
