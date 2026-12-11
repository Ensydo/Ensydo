/**
 * The main window's state for the web app's telemetry (HZ2LTWiP): shown, focused, minimized, and
 * after a time out of sight, how long it was and how much CPU the app's processes used meanwhile.
 * A window behind others or hidden in the tray draws at ~1 fps with `document.hidden` false, so
 * the page alone can't tell a throttled window's frames from real jank, nor see what the app
 * costs while nobody looks (power). Counts and times only; the page sends it only with
 * diagnostics on (apps/web/src/lib/telemetry-session.ts).
 */

export interface WindowState {
  shown: boolean;
  focused: boolean;
  minimized: boolean;
}

/** A time the window was out of sight (hidden in the tray or minimized), ended by showing it */
export interface HiddenSpell {
  ms: number;
  /** CPU time of all the app's processes meanwhile (ms) */
  cpuMs: number;
  /** The same by kind of process: browser (this one), tab (the page), gpu, other */
  cpu: Record<string, number>;
}

export interface WindowStateMessage {
  state: WindowState;
  /** Set when this change ended a time out of sight */
  hidden?: HiddenSpell;
}

/** What's read of the window (Electron's BrowserWindow) */
export interface WatchedWindow {
  isVisible(): boolean;
  isFocused(): boolean;
  isMinimized(): boolean;
  on(event: string, listener: () => void): unknown;
}

/** Electron's app.getAppMetrics(), as far as it's read */
export type AppMetrics = () => {
  pid: number;
  type: string;
  cpu: { cumulativeCPUUsage?: number };
}[];

const EVENTS = ['show', 'hide', 'minimize', 'restore', 'focus', 'blur'];

const kind = (type: string) =>
  type === 'Browser' ? 'browser' : type === 'Tab' ? 'tab' : type === 'GPU' ? 'gpu' : 'other';

/** CPU seconds used so far, by process */
function cpuNow(metrics: AppMetrics) {
  const by = new Map<number, { kind: string; s: number }>();
  for (const p of metrics())
    by.set(p.pid, { kind: kind(p.type), s: p.cpu.cumulativeCPUUsage ?? 0 });
  return by;
}

export const stateOf = (w: WatchedWindow): WindowState => ({
  shown: w.isVisible(),
  focused: w.isFocused(),
  minimized: w.isMinimized(),
});

const outOfSight = (s: WindowState) => !s.shown || s.minimized;

/**
 * Follows `w` and calls `send` on every change of its state. A process started while it was out of
 * sight counts from 0; one that ended meanwhile isn't counted.
 */
export function watchWindow(
  w: WatchedWindow,
  send: (message: WindowStateMessage) => void,
  metrics: AppMetrics,
  now: () => number = Date.now,
) {
  let last = stateOf(w);
  let since: { at: number; cpu: ReturnType<typeof cpuNow> } | null = outOfSight(last)
    ? { at: now(), cpu: cpuNow(metrics) }
    : null;
  const changed = () => {
    const state = stateOf(w);
    if (
      state.shown === last.shown &&
      state.focused === last.focused &&
      state.minimized === last.minimized
    )
      return;
    last = state;
    let hidden: HiddenSpell | undefined;
    if (outOfSight(state)) {
      since ??= { at: now(), cpu: cpuNow(metrics) };
    } else if (since) {
      const cpu: Record<string, number> = {};
      let cpuMs = 0;
      for (const [pid, p] of cpuNow(metrics)) {
        const ms = Math.max(0, (p.s - (since.cpu.get(pid)?.s ?? 0)) * 1000);
        cpu[p.kind] = Math.round((cpu[p.kind] ?? 0) + ms);
        cpuMs += ms;
      }
      hidden = { ms: now() - since.at, cpuMs: Math.round(cpuMs), cpu };
      since = null;
    }
    send(hidden ? { state, hidden } : { state });
  };
  for (const event of EVENTS) w.on(event, changed);
}
