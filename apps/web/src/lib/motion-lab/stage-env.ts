/**
 * What the motion lab's stage (stage.ts) needs before the app loads (hooks.client.ts): whether
 * this window is the stage and its scenario. Kept apart from stage.ts, so the hooks don't load the
 * app's data layer, and from the scenarios (stage-prefs.ts): every start loads this module.
 */
import type { placing, tunePlacing } from '#lib/details-place.js';

export const STAGE_NAME = 'motion-stage';

/** What the playground (or the check) asks the stage for */
export interface StageConfig {
  scenario: string;
  /** Animation playback rate (1: normal) */
  speed?: number;
  theme?: 'light' | 'dark';
  /** Work waits for animations (html[data-calm], calm.ts); on unless false, as in the app */
  calm?: boolean;
  /** /dev/calm: false: no task's details built ahead (WarmCard.svelte, html[data-warm=off]) */
  warm?: boolean;
  /** /dev/calm: the editor isn't loaded in the background, so the first task opening loads it */
  coldEditor?: boolean;
  /**
   * /dev/calm: as much data as a real account (FILLER_*), and a sync server in memory with another
   * device on it, so changes arrive through the app's real sync (stage.ts, memory-server.ts)
   */
  realistic?: boolean;
  /**
   * This many more tasks in other lists and areas (bulk.ts), as a long-used account has: what a tap
   * costs at 20,000 tasks (the first-frame survey, vqIA5OV6)
   */
  bulk?: number;
  /** A lab's stylesheet on the stage before the app starts (hooks.client.ts) */
  css?: string;
  /** The demo lists, tags and habits in colour (COLORFUL in scenarios.ts) */
  colorful?: boolean;
  /** The accent colour (lib/appearance.ts), written to the demo's settings */
  accent?: string;
  /** A lab's device settings on top of the scenario's (e.g. `ensydo:accent`) */
  prefs?: Record<string, string>;
  /** /dev/row-wrap: the list's view options over the scenario's (title lines, description) */
  listView?: { lines?: number; notes?: boolean };
  /** /dev/row-wrap: where rows put their details (lib/details-place.ts `placing`) */
  placing?: Partial<typeof placing>;
  /**
   * /dev/open: its tuning of the card over a task's row (`lift`, lib/float-card.ts) comes with
   * the settings below
   */
  open?: 'lift';
  /** /dev/open: opens at most half the screen high, swipes up and down */
  floatMax?: boolean;
  /** /dev/open, desktops: full screen is the side panel (default), else the whole list pane */
  floatPanel?: boolean;
  /** /dev/open, desktops: the list dims or steps back as on phones (default: it stays) */
  floatDim?: boolean;
  /** /dev/open, desktops: how the card stands out without darkening the list (float-card.ts) */
  floatRaise?: import('#lib/float-card.js').FloatRaise;
  /** /dev/open: the swipes' distances and speeds (the lab changes them live too) */
  floatTune?: Partial<import('#lib/float-card.js').FloatTune>;
}

declare global {
  interface Window {
    motionStage?: import('./stage').MotionStage;
    /** Set by `pnpm motion:check` (init script) or read from the playground (its parent) */
    motionLabConfig?: StageConfig;
    /** Several stages on one page (a lab's side by side): by their frame's `data-stage-config` */
    motionLabConfigs?: Record<string, StageConfig>;
    /**
     * On the stage: this browser's own localStorage (the app's is the stage's, in memory), for
     * what a lab keeps across stages (the text tuner's values)
     */
    deviceStorage?: Storage;
    /** On the stage: other rules for the rows' details at once (/dev/row-wrap) */
    tunePlacing?: typeof tunePlacing;
  }
}

/**
 * Whether this window is the stage. Its name alone isn't enough: any site can open a window by
 * that name, with a config (and a stylesheet) in the URL. So the window must also come from this
 * origin: a frame on one of our pages (a lab's), a tab one of our labs turned into the stage
 * (markStage), or a test that set the config before the page loaded (an init script).
 */
export const isMotionStage = () =>
  typeof window !== 'undefined' && window.name === STAGE_NAME && openedHere();

/** Set in the tab by markStage: only our own pages write this origin's sessionStorage. */
const MARK_KEY = 'motion-stage-marked';

function openedHere(): boolean {
  // An init script (motion:check, pixel-check): nothing from another origin can set it.
  if (window.motionLabConfig) return true;
  try {
    // A frame: only when its parent is one of our pages (reading another origin's throws).
    if (window.parent !== window) return window.parent.location.origin === location.origin;
    return sessionStorage.getItem(MARK_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Makes `win` (this tab, or one a lab just opened, still on about:blank) the stage once it
 * navigates to `/?motion-stage`: its name and the mark isMotionStage looks for.
 */
export function markStage(win: Window = window) {
  win.name = STAGE_NAME;
  try {
    win.sessionStorage.setItem(MARK_KEY, '1');
  } catch {
    // No storage: the tab boots the app, not the stage.
  }
}

/** Back on a lab's page in a tab that was the stage: the app boots there again, not the stage. */
export function unmarkStage() {
  if (window.name === STAGE_NAME) window.name = '';
  try {
    sessionStorage.removeItem(MARK_KEY);
  } catch {
    // (Nothing to remove.)
  }
}

/** Which of several stages on one page this is (its frame's `data-stage-config`), if any */
export function stageKey(): string | undefined {
  try {
    return (window.frameElement as HTMLElement | null)?.dataset.stageConfig;
  } catch {
    return undefined;
  }
}

export function stageConfig(): StageConfig {
  try {
    if (window.motionLabConfig) return window.motionLabConfig;
    const key = stageKey();
    const own = key ? window.parent.motionLabConfigs?.[key] : undefined;
    if (own) return own;
    if (window.parent !== window && window.parent.motionLabConfig)
      return window.parent.motionLabConfig;
  } catch {
    // Not the playground's frame.
  }
  const params = new URLSearchParams(location.search);
  // A lab's stage opened as a page of its own (/dev/open's "Open on its own", the text tuner):
  // its config in the URL, kept for the tab, as the app moves on to other URLs and reloads.
  const lab = params.get('lab') ?? (params.has('scenario') ? null : ownConfig());
  if (lab) {
    try {
      const config = JSON.parse(lab) as StageConfig;
      keepConfig(lab);
      return config;
    } catch {
      // The scenario alone.
    }
  }
  return { scenario: params.get('scenario') ?? 'list' };
}

const OWN_KEY = 'motion-stage-lab';
/** A stage of its own (a tab, not a lab's frame): the config it was opened with */
function ownConfig(): string | null {
  try {
    return window.parent === window ? sessionStorage.getItem(OWN_KEY) : null;
  } catch {
    return null;
  }
}
function keepConfig(lab: string) {
  try {
    if (window.parent === window) sessionStorage.setItem(OWN_KEY, lab);
  } catch {
    // (No storage: a reload starts on the plain list.)
  }
}
