import type { Attributes } from '@opentelemetry/api';
import { pathClass } from './addresses';
import type { StartTimes } from './native/vault-timing';
import { nativeAttributes, vaultAttributes, vaultEvents } from './telemetry-vault';

/**
 * Marks the app sets while starting, in order: its code runs ([...path]/+page.svelte), boot
 * begins (after the native parts in the Android app), the token is loaded, the local database is
 * open (`db`: its upgrades included), then app.svelte.ts's, sync-loop's and workspace/data's
 * steps. `device`: unlocked with the device's copy of the session key (offline-first, its unwrap
 * done), so `me` comes later, from the first sync's session check. Between `unlocked` and `ready`
 * (sync-loop `start`): the local key checked against the master key (`kept`; at once on a locked
 * start, which has no master key to check with), the local key opened (`keyring`), the sync
 * engine made (`engine`); from there to `ready`, the rest of the early read of the records
 * (boot's `readEarly`), which the first frame waits for. The local key's own steps (local-key.ts,
 * NyeOW4tD), begun by that early read and so often before `unlocked`: its value read from the
 * database (`key-read`), unwrapped by the vault (`key-vault`: the Keystore in the Android app),
 * the kernel there for it (`key-sodium`); and in `kept`'s check, the master key's copy read and
 * opened (`key-copy`) beside the key's load, then that load awaited (`key-loaded`); after it, a
 * copy sealed anew or a key wrapped anew, up to `kept`.
 */
export const START_MARKS = [
  'ensydo:js',
  'ensydo:boot',
  'ensydo:token',
  'ensydo:db',
  'ensydo:device',
  'ensydo:me',
  'ensydo:unlocked',
  'ensydo:key-read',
  'ensydo:key-vault',
  'ensydo:key-sodium',
  'ensydo:key-copy',
  'ensydo:key-loaded',
  'ensydo:kept',
  'ensydo:keyring',
  'ensydo:engine',
  'ensydo:ready',
  'ensydo:loaded',
  'ensydo:painted',
];

/** Where this device keeps the build it started last (startVersion) */
export const VERSION_KEY = 'ensydo:start-version';

/**
 * Whether this is the first start of build `version` on this device (an update, or the first
 * start at all), and keeps it as the last one. Null when storage is blocked.
 */
export function startVersion(version: string, storage: Pick<Storage, 'getItem' | 'setItem'>) {
  try {
    const last = storage.getItem(VERSION_KEY);
    if (last !== version) storage.setItem(VERSION_KEY, version);
    return last !== version;
  } catch {
    return null;
  }
}

/** One "app start" span as telemetry-otel sends it: times in ms since the navigation */
export interface StartSpan {
  attributes: Attributes;
  events: { name: string; at: number }[];
  end: number;
  /** All of it in the foreground: only those go into the histogram */
  foreground: boolean;
}

/**
 * The "app start" span of a page load whose first screen with tasks is painted (`painted`), or
 * null for one that asked something on the way (no `unlocked`: a login or unlock screen). Content
 * free: counts, timings, versions and kinds only. A start that spent time in the background
 * (opened there, as the desktop app does at login and after an update, an update reload in a
 * background tab, left meanwhile) is sent too, with `ensydo.start.hidden` and, when it came to the
 * foreground before it was painted, a `shown` event; it isn't how fast the app starts, so it stays
 * out of the histogram (`foreground`).
 */
export function startSpan(
  marks: PerformanceMark[],
  painted: PerformanceMark,
  {
    nav,
    hidden,
    shown,
    newVersion,
    sw,
    vault = [],
    launch,
  }: {
    nav: PerformanceNavigationTiming | undefined;
    /** Whether the page was in the background at some point (visibility.ts hiddenSince(0)) */
    hidden: boolean;
    /** When it first came to the foreground after opening in the background */
    shown: number | undefined;
    /** startVersion */
    newVersion: boolean | null;
    /** Whether a service worker controls the page */
    sw: boolean;
    /** The Android app's Keystore calls (native/vault-timing.ts `ensydo:vault` measures) */
    vault?: PerformanceEntry[];
    /** The Android app's native start (NativePlugin.startTimes), with the page's timeOrigin */
    launch?: { times: StartTimes | null; timeOrigin: number };
  },
): StartSpan | null {
  if (!marks.some((m) => m.name === 'ensydo:unlocked')) return null;
  const detail = (name: string) =>
    marks.find((m) => m.name === name)?.detail as Record<string, number> | undefined;
  const attributes: Attributes = {
    'ensydo.start.records': detail('ensydo:loaded')?.records,
    'ensydo.start.rows': (painted.detail as { rows?: number } | undefined)?.rows,
    'ensydo.start.cached_shell': nav ? nav.transferSize === 0 : undefined,
    'ensydo.start.sw': sw,
    'ensydo.start.device': marks.some((m) => m.name === 'ensydo:device'),
    // 'cache': the page came from the service worker's static route, without starting it (its
    // fetch handler sets workerStart); 'worker': from the handler
    'ensydo.start.sw_route': sw && nav ? (nav.workerStart === 0 ? 'cache' : 'worker') : undefined,
    // Where it opened (the browser reopens a tab at its address): root, list, task, view, other
    'ensydo.start.path': nav ? pathClass(new URL(nav.name).pathname) : undefined,
    'ensydo.start.hidden': hidden,
    // The first start of this build here: an update's reload (or launch) reads and upgrades more
    'ensydo.start.new_version': newVersion ?? undefined,
    // navigate (a launch, a link), reload (an update's, or the user's), back_forward
    'ensydo.start.nav': nav?.type,
    ...vaultAttributes(vault, painted.startTime),
    ...(launch ? nativeAttributes(launch.times, launch.timeOrigin) : {}),
  };
  const events = [
    ...(nav ? [{ name: 'html', at: nav.responseEnd }] : []),
    ...marks.map((m) => ({ name: m.name.slice('ensydo:'.length), at: m.startTime })),
    ...vaultEvents(vault, painted.startTime),
    ...(hidden && shown !== undefined && shown <= painted.startTime
      ? [{ name: 'shown', at: shown }]
      : []),
  ].sort((a, b) => a.at - b.at);
  return { attributes, events, end: painted.startTime, foreground: !hidden };
}
