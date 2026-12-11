import type { MotionAction } from './motion-lab/scenarios';
type Attributes = Record<string, number | string | boolean>;

let sink: ((name: string, start: number, attributes: Attributes) => void) | null = null;

/** Where `traceSpan` sends to while telemetry runs (./telemetry), null when it's off. */
export function setSpanSink(to: typeof sink) {
  sink = to;
}

/**
 * Sends one span of the app's own that ends now, if telemetry runs (`start`: epoch ms). Counts,
 * sizes and timings only, never content. Kept apart from ./telemetry so code
 * that reports doesn't load it.
 */
export function traceSpan(name: string, start: number, attributes: Attributes) {
  sink?.(name, start, attributes);
}

/** Telemetry runs now (diagnostics on): spans would be sent */
export const spanSinkOn = () => sink !== null;

/**
 * Which app action a user's input started (LRngvoPK), for the telemetry's Event Timing spans
 * (telemetry-interactions.ts): `actionLabel('open')` at the start of a handler, in the input's own
 * call stack (before any await). A drag says when it starts and ends (`dragLabel`), so its frames
 * are measured as one episode. Names are the motion e2e's action ids where there is one
 * (motion-lab/scenarios.ts, `MotionAction`), so real use and the first-frame budgets compare.
 *
 * Loaded with the app, so kept tiny: nothing is kept while telemetry is off.
 */

/**
 * The motion e2e's ids (`MotionAction`), and these where it has none (type only: no bytes at start)
 */
export type ActionName =
  | MotionAction
  | 'uncheck'
  | 'pick'
  | 'menu'
  | 'task-menu'
  | 'menu-pick'
  | 'search'
  | 'move-key'
  | 'task-key'
  | 'drag-section'
  | 'area-drag'
  | 'drop'
  | 'drag-cancel';

type Sink = (name: ActionName, drag?: boolean) => void;
let labels: Sink | null = null;

/** Where the labels go while telemetry runs (telemetry-interactions.ts), null when it's off */
export function setLabelSink(to: Sink | null) {
  labels = to;
}

/** The action the current input runs (a name, never content) */
export function actionLabel(name: ActionName) {
  labels?.(name);
}

/**
 * A drag began (`on`: its frames are one episode named `name`) or ended (`name`: `drop` or
 * `drag-cancel`, its input's label)
 */
export function dragLabel(name: ActionName, on: boolean) {
  labels?.(name, on);
}
