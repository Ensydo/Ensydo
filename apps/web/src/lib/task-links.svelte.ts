import type { Task } from '@ensydo/kernel';
import { aimAtComment } from './comment-links.svelte.js';
import { plainTitle } from './links.js';
import { serverUrl } from './native/platform.js';

/**
 * Links to this server's tasks and lists (`https://<server>/t/<code>`, what "Copy link" gives) in
 * titles, descriptions and comments (IWfxLylL). A task's shows as a chip with its title, read from
 * this device's data; one this device doesn't have shows its code, which the link holds anyway,
 * so a link to something the user can't see gives nothing away. Clicked, they open in the app
 * (on Android not in a Custom Tab), as a search result would.
 */
type Source = {
  /** The task a link code stands for, if this device has it */
  find: (code: string) => Task | undefined;
  /** Shows the task, open, in its list; `outside`: from a link opened outside the app */
  open: (task: Task, outside: boolean) => void;
  /**
   * Opens one of the app's paths (a list, or a task this device doesn't have yet, or not read in
   * yet: a cold start's App Link); `outside`: from a link opened outside the app
   */
  go: (path: string, outside: boolean) => void;
  /** Reads the data the chips come from (to follow its changes) */
  version: () => unknown;
};

// Set by the main screen (Workspace); elsewhere (the extension's popup) links open as any other.
let source = $state.raw<Source | null>(null);

// A link the Android app was opened with before the main screen was up (locked, starting).
let waiting: string | null = null;

export function provideTaskLinks(s: Source) {
  source = s;
  const href = waiting;
  waiting = null;
  // Not inside the caller's effect: opening changes state.
  if (href) setTimeout(() => openInApp(href, true));
  return () => {
    if (source === s) source = null;
  };
}

const APP_PATH = /^\/(?:[^?#]*\/)?[tl]\/[0-9A-Za-z]+\/?$/;

/** The app's own path a link points to (`/t/…`, `/l/…`, a view + `/t/…`), or null. */
export function appPath(href: string): string | null {
  let url: URL;
  try {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- read once, not state
    url = new URL(href);
  } catch {
    return null;
  }
  const origins = [location.origin, serverUrl()].filter(Boolean).map((o) => {
    try {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- read once, not state
      return new URL(o).origin;
    } catch {
      return null;
    }
  });
  if (!origins.includes(url.origin) || !APP_PATH.test(url.pathname)) return null;
  return url.pathname.replace(/\/$/, '');
}

/** The task code in a link to one of this server's tasks, or null. */
export const taskLinkCode = (href: string) =>
  appPath(href)?.match(/\/t\/([0-9A-Za-z]+)$/)?.[1] ?? null;

/** The task a link points to: one of this server's that this device has, else undefined. */
export function linkedTask(href: string): Task | undefined {
  const code = taskLinkCode(href);
  return code ? source?.find(code) : undefined;
}

export type TaskChip = {
  /** The task's title (plain), or the link's code when this device doesn't have it */
  label: string;
  state: 'open' | 'done' | 'unknown';
};

/** How a link to a task shows. Reactive: follows the task's title and state. */
export function taskChip(code: string, untitled: string): TaskChip {
  const task = source?.find(code);
  if (!task) return { label: code, state: 'unknown' };
  return {
    label: plainTitle(task.title).trim() || untitled,
    state: task.completedAt || task.deletedAt ? 'done' : 'open',
  };
}

/**
 * Whether a link's text is just its address (a pasted link) or the task's code (`[M8mii9G2](…)`,
 * as agents write them), so the chip shows the title.
 */
export function bareLink(text: string, href: string) {
  const strip = (s: string) =>
    s
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/$/, '');
  return strip(text) === strip(href) || text.trim() === taskLinkCode(href);
}

/**
 * Opens one of the app's links in the app; false for any other link (or outside the app).
 * `outside`: the link came from outside the app (an App Link), not from a task in it.
 */
export function openInApp(href: string, outside = false): boolean {
  const path = appPath(href);
  if (!path || !source) return false;
  const code = path.match(/\/t\/([0-9A-Za-z]+)$/)?.[1];
  const task = code ? source.find(code) : undefined;
  // A link to one of its comments (`#c-…`): that one is shown once the task is.
  if (code) aimAtComment(code, href);
  if (task) source.open(task, outside);
  // A list, or a task not here (yet): the route finds it, or says it isn't shared.
  else source.go(path, outside);
  return true;
}

/**
 * A link the Android app was opened with (an App Link to `/t/…` or `/l/…`): opened now, or once
 * the main screen is up. False for any other link.
 */
export function openFromOutside(href: string): boolean {
  if (!appPath(href)) return false;
  if (!openInApp(href, true)) waiting = href;
  return true;
}

/** Changes whenever what chips show may have (for code outside Svelte's reactivity). */
export const taskLinksVersion = () => source?.version();
