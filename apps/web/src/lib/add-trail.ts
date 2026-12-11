import { reportProblem, type ProblemState } from './report';

/**
 * The last steps of adding a task (+ pressed, dragged, dropped, a card opened, a save started,
 * settled, a card closed), kept in memory and sent along with every report of a new task that
 * ended without being saved (lJpkbOZ4), so the telemetry shows how it got there. Only step names,
 * lengths, flags and timings: never what was written (docs/architecture.md, Telemetry).
 */

const MAX_STEPS = 24;
type Step = { at: number; step: string; state?: ProblemState };
const steps: Step[] = [];

/** Notes a step of adding a task. */
export function addStep(step: string, state?: ProblemState) {
  steps.push({ at: Date.now(), step, ...(state ? { state } : {}) });
  if (steps.length > MAX_STEPS) steps.shift();
}

/**
 * A new task that may be lost: reported as a warning (with a stack of where it happened, the
 * add flow's state and its last steps) to the server's log. Never throws.
 */
export function reportAddLoss(where: string, state: ProblemState) {
  addStep(`lost: ${where}`, state);
  const now = Date.now();
  reportProblem(`add lost: ${where}`, {
    ...state,
    steps: steps.map((s) => `-${now - s.at}ms ${s.step}${s.state ? ` ${flat(s.state)}` : ''}`),
  });
}

function flat(state: ProblemState) {
  return Object.entries(state)
    .map(([k, v]) => `${k}=${Array.isArray(v) ? v.length : v}`)
    .join(' ');
}
