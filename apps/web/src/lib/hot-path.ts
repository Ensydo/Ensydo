/**
 * The hot-path guard (9Ro5GapB): says when a builder that walks every task (`coldPath` in
 * @ensydo/kernel: link codes, …) runs inside an interaction's window, from its input (a tap, a click,
 * a key, Back) to the first frame drawn after it, where it delays what the user is waiting to see
 * (docs/development.md#a-tap-does-only-its-first-frame, rule 2). Each one logs `[hot-path] <name> ran
 * in <interaction>` with its stack and is kept in `window.__hotPathReports`.
 *
 * Dev builds and test runs only: hooks.client.ts loads this module when `import.meta.env.DEV` or
 * when the page asked for it (`window.__hotPath`, set by an init script before the app loads: the
 * motion stage's and every e2e context's). Production never loads it; `coldPath` there only calls
 * its builder. Each `[hot-path]` line fails the e2e or e2e-motion test it was logged in (their
 * fixtures, qG079enN).
 */
import { guardColdPaths } from '@ensydo/kernel';
import { INPUT_EVENTS } from './input-events';

export interface HotPathReport {
  /** The builder's `coldPath` name */
  name: string;
  /** What started the window: the event's type and where (`pointerdown on button "Save"`) */
  interaction: string;
  /** How long after the input it ran (ms): work that only happened to run then comes late */
  after: number;
  stack: string;
}

declare global {
  interface Window {
    /** Asks for the guard before the app loads ('report') */
    __hotPath?: string;
    __hotPathReports?: HotPathReport[];
    /** How often each builder has run on this page, in a window or not (tests wait for one) */
    __coldPathRuns?: Record<string, number>;
  }
}

/**
 * At the latest, a window closes this long after its input (ms): a page that draws no frame (a
 * hidden tab) would otherwise keep it open
 */
const WINDOW_MAX_MS = 1000;

/**
 * Where an event happened, short: `button "Save"`, `li[data-testid=task-row]`. A name with
 * what it's for (lib/named: "Mark as done: …") only up to there: never a task's title.
 */
function where(target: EventTarget | null): string {
  if (!(target instanceof Element)) return target === window ? 'window' : 'document';
  const id = target.getAttribute('data-testid');
  const label = id ? '' : (target.getAttribute('aria-label') ?? '').split(':')[0]!;
  return `${target.localName}${id ? `[data-testid=${id}]` : ''}${label ? ` "${label.slice(0, 40)}"` : ''}`;
}

/**
 * The window logic on its own (tests drive it with fake frames): `begin` at an input, `frame`
 * when the frame after it has been drawn, `open` the interaction whose frame hasn't been
 */
export function interactionWindow() {
  let open: string | null = null;
  let at = 0;
  let token = 0;
  return {
    get open() {
      return open;
    },
    /** When the open window's input came (performance.now()) */
    get at() {
      return at;
    },
    /** An input: its window opens (a later input's replaces an earlier one's) */
    begin(what: string, now = 0) {
      open = what;
      at = now;
      return ++token;
    },
    /** The frame after input `t` is drawn: its window closes (unless a later input opened one) */
    end(t: number) {
      if (t === token) open = null;
    },
  };
}

/** Starts the guard (once) */
export function installHotPathGuard() {
  if (window.__hotPathReports) return;
  // (Once: a second call would wrap a guard in a guard.)
  const reports: HotPathReport[] = (window.__hotPathReports = []);
  const runs: Record<string, number> = (window.__coldPathRuns = {});
  const w = interactionWindow();
  const begin = (e: Event) => {
    const t = w.begin(`${e.type} on ${where(e.target)}`, performance.now());
    const end = () => w.end(t);
    // The first frame after the input: its callbacks, then a task after it (the frame is drawn
    // by then). A motion the input started begins in that frame, so it's inside the window.
    requestAnimationFrame(() => setTimeout(end));
    setTimeout(end, WINDOW_MAX_MS);
  };
  for (const type of INPUT_EVENTS) addEventListener(type, begin, { capture: true });
  guardColdPaths((name) => {
    runs[name] = (runs[name] ?? 0) + 1;
    const interaction = w.open;
    if (!interaction) return;
    // (Deep: the builder's own frames in the kernel fill V8's default 10, and the caller, the
    // one thing a report needs to name, was cut off: app-menu's report on CI, VZbYkqFI.)
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 80;
    const stack = (new Error().stack ?? '').split('\n').slice(2).join('\n');
    Error.stackTraceLimit = limit;
    // (Anything that runs before the frame is in the window, a timer or a sync's merge too: `after`
    // and the stack tell the tap's own work from that.)
    const after = Math.round(performance.now() - w.at);
    reports.push({ name, interaction, after, stack });
    // (When, in the line: on CI it's all a flaky run leaves, and a builder that came 1 ms after the
    // key is the key's, one 400 ms after it something the start was still doing, VZbYkqFI.)
    console.warn(
      `[hot-path] ${name} ran in ${interaction}, ${after} ms after it (${Math.round(performance.now())} ms after the page's start)\n${stack}`,
    );
  });
}
