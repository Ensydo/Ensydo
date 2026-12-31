import { navigating, page } from '$app/state';
import { goto, pushState } from '$app/navigation';
import { tick, untrack } from 'svelte';
import { afterPaint } from './gradually.svelte.js';

/**
 * Entry ids, unique across loads too: a screen's entry (`screenEntry`) can outlive a reload in
 * `page.state`, and a new one with the same id would read as still there after Back.
 */
let count = Date.now();
/** The app's own Back (`goBack`) until it has landed */
let backing = $state.raw<Promise<void> | null>(null);
/** That Back only leaves the entry of a sheet or dialog closed in the app */
let leaving = false;
/**
 * Closed layers whose entry is about to be left (`backEntry`'s `left`): a task later, or once a
 * Back on its way has landed
 */
let queued = 0;
/** Entries still to be pushed after a frame (`backEntry`'s `late`) */
let pushing = 0;
/** Their ids */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
const closing = new Set<number>();
/** The ids of the layers open now */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
const opened = new Set<number>();
/**
 * Whether the entry shown belongs to a sheet or dialog that's open or whose entry is about to be
 * left. Not one closed long ago: the browser's Forward comes back to its entry, `page.state` names
 * it again, and nothing will ever leave it (wfgdxuBA).
 */
export const onLayer = () =>
  (page.state.layers ?? []).some((id) => opened.has(id) || closing.has(id));
/** A closed layer's entry is about to be left */
export const layerClosing = () => closing.size > 0;
/**
 * For tests: `data-backing` on <html> while the app's own Back is coming or on its way. A page
 * load started meanwhile (the e2e's `goto`, `reload`) is cancelled by it: `net::ERR_ABORTED`.
 */
function mark() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (backing || queued) root.dataset.backing = '';
  else delete root.dataset.backing;
  if (pushing) root.dataset.pushing = '';
  else delete root.dataset.pushing;
}
/** Phone-sized, as MainApp's `phone` */
const PHONE = '(max-width: 639px)';

/**
 * `history.back()`, for every Back the app does itself (`steps` -1: one forward). Until its popstate has landed, SvelteKit
 * still counts the entry being left: a `pushState` or `goto` meanwhile gets that entry's index,
 * and the push after it deletes the entry the browser is really on, so the next navigation fails
 * ("Cannot set properties of undefined (setting 'scroll')"). So those wait: `backPending` (in an
 * effect, which runs again once it's landed) or `landed`.
 */
export function goBack(leave = false, steps = 1): Promise<void> {
  const done = new Promise<void>((resolve) => {
    const end = () => {
      removeEventListener('popstate', end);
      clearTimeout(timer);
      // After SvelteKit's own popstate listener.
      setTimeout(resolve);
    };
    addEventListener('popstate', end);
    // Nothing to go back to.
    const timer = setTimeout(end, 1000);
  });
  backing = done;
  leaving = leave;
  mark();
  void done.then(() => {
    if (backing !== done) return;
    backing = null;
    leaving = false;
    mark();
  });
  if (steps === 1) history.back();
  else history.go(-steps);
  return done;
}

/** The path an in-place URL change (`inPlace`) is going to, while it runs */
let rewriting: string | null = null;
/** That change, until it has landed: a new entry waits for it (`backEntry`) */
let rewrite: Promise<void> | null = null;

/**
 * Changes the URL in place (Settings' section), keeping the entry's sheets and dialogs: not a
 * navigation away, so one of them closing meanwhile still leaves its entry.
 */
export function inPlace(path: string): Promise<void> {
  rewriting = path;
  const done = (async () => {
    try {
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved by the caller
      await goto(path, { replace: true, reset: false, state: { ...page.state } });
    } finally {
      if (rewriting === path) rewriting = null;
    }
  })();
  rewrite = done;
  void done.finally(() => {
    if (rewrite === done) rewrite = null;
  });
  return done;
}

/** What closes in steps (`closingUp`), until it has closed: a new entry waits for it */
let closes: Promise<void> | null = null;

/**
 * `done`: what's on screen is closing, but its URL and entries only go a moment later (Settings on
 * one of its pages: the page's entry first). What opened in the same tap gets its entry after it.
 */
export function closingUp(done: Promise<void>) {
  // (Its effects too, which start to leave its entry or write its URL.)
  const all = done.then(tick);
  closes = all;
  const end = () => {
    if (closes === all) closes = null;
  };
  void all.then(end, end);
}

/**
 * The app's own Back is only leaving a closed sheet's or dialog's entry: where it lands isn't
 * where the user goes (a view chosen in it meanwhile stays; the URL follows once it's landed).
 */
export const leavingEntry = () => backing !== null && leaving;
/** The app's own Back hasn't landed yet (reactive) */
export const backPending = () => backing !== null;
/** Once the app's own Back has landed */
export const landed = (): Promise<void> => backing ?? Promise.resolve();

/**
 * Gives an open layer a history entry of its own (shallow, same URL; ids in `page.state.layers`,
 * the newest last), so that Back closes it: `close` runs when Back has taken the entry away.
 * Returns `leave`, for when it closes in the app: the entry is left again, unless a navigation
 * from inside it (a link in a menu) already took its place. `close` gets true when `closeLayers`
 * closes it, not Back. Returning 'stay' for a Back that wasn't meant for it (the keyboard's) keeps
 * it open, by going forward to its entry again. Not by a new one: a page that adds an entry without
 * a tap or key has all its entries skipped by Chrome's Back, so the next one left the app (tC557qOX).
 * Another Back meanwhile took it further from its entry: `close(true)` then, and 'stay' to that
 * goes on forward. 'stay' to `closeLayers`: its entry is left with the others', and it gets a new one.
 *
 * `late`: pushed once the layer's first frame is drawn, not in the moment it opens. SvelteKit's
 * `pushState` reads the page's scroll position, which makes the browser work out the styles of
 * everything the opening just changed then and there, in the tap: 8–20 ms at 4× for the phone
 * bar's cards (yuIfXSys). `data-pushing` on <html> until it's pushed (tests' Back waits for it).
 */
export function backEntry(
  close: (outside: boolean) => unknown,
  late = false,
  layer = true,
): () => void {
  const id = ++count;
  /** Our entry is in the history, or about to be */
  let entry = false;
  let pushed = false;
  const hold = () => {
    entry = true;
    opened.add(id);
    if (layer) layers.add(dismiss);
  };
  const drop = () => {
    entry = false;
    opened.delete(id);
    removeEventListener('popstate', popped);
    layers.delete(dismiss);
  };
  // `closeLayers`: closed, its entry left with the others'.
  const dismiss = () => {
    if (!entry) return;
    drop();
    if (close(true) === 'stay') again();
  };
  // Stays though its entry is gone: a new one, once what took it away has landed.
  const again = () => {
    hold();
    pushed = false;
    queueMicrotask(start);
  };
  hold();

  /** Going forward to our entry again (`close` returned 'stay') */
  let returning = false;
  const gone = () => entry && !page.state.layers?.includes(id);
  // Back: our entry is gone. Only then (by popstate): the app rewriting the URL isn't Back.
  const popped = () =>
    setTimeout(() => {
      if (returning || !gone()) return;
      drop();
      if (close(false) === 'stay') forward();
    });
  const forward = (tries = 5) => {
    hold();
    addEventListener('popstate', popped);
    returning = true;
    void goBack(true, -1).then(() => {
      returning = false;
      if (!gone()) return;
      // Not there yet (another Back meanwhile): closed after all, unless it stays for that too.
      drop();
      if (close(true) !== 'stay') return;
      if (tries > 1) forward(tries - 1);
      else again();
    });
  };
  let waits = false;
  /** `data-pushing` while it waits for something else to land */
  const waiting = (on: boolean) => {
    if (waits === on) return;
    waits = on;
    pushing += on ? 1 : -1;
    mark();
  };
  const push = () => {
    waiting(false);
    if (!entry) return;
    pushState('', { ...page.state, layers: [...(page.state.layers ?? []), id] });
    pushed = true;
    addEventListener('popstate', popped);
  };
  // Another layer's entry is still being left: after it. Also one closed in the same moment (a
  // phone's menu sheet whose item opens this, ws38nyWK): ours on top of its entry would keep it
  // from being left, and Back would land on it with nothing to close. Checked once the effects of
  // that moment have run (its `leave` among them), again once its Back has started, and once that
  // has landed: it may have been another one, which the closed layer's own still waits for (a busy
  // screen going forward to its entry as its next step shows, tC557qOX).
  // A URL written in place still on its way (Settings closing as the sync flow's step 1 opens,
  // YFhqmyzw): after it, else ours goes on top of the old URL's entry and the rewrite lands on
  // ours, so Back comes to the old URL (Settings again). Settings closing from one of its pages
  // write that URL only a moment later (`closingUp`): after that too.
  const start = () => {
    if (!closes && !backing && !rewrite && !queued) return push();
    waiting(true);
    if (closes) void closes.then(start, start);
    else if (backing) void backing.then(start);
    else if (rewrite) void rewrite.then(start, start);
    else setTimeout(start);
  };
  if (late) {
    pushing++;
    mark();
    void afterPaint().then(() => {
      // (First, so that `data-pushing` stays when it still has to wait.)
      start();
      pushing--;
      mark();
    });
  } else queueMicrotask(start);

  return () => {
    if (!entry) return;
    drop();
    if (!pushed) return;
    // After whatever the click that closed it does next, such as navigating somewhere.
    const left = () => {
      // Another Back is on its way (`closeLayers` for a notification, as the drawer closed):
      // page.state still shows our entry, but that Back may be leaving it. Once it's landed, it
      // shows whether ours is still there; going back now went one entry too far (yraxUNMP).
      if (backing) return void backing.then(left);
      queued--;
      leaveOurs();
      mark();
    };
    const leaveOurs = () => {
      if (navigating.to && navigating.to.url.pathname !== rewriting) {
        closing.delete(id);
        return;
      }
      // Ours and the others on top closed with it (a submenu's sheet and its menu's): left in one
      // Back, so nothing opened meanwhile lands between them and the second takes it away.
      const stack = page.state.layers ?? [];
      let n = 0;
      while (n < stack.length && closing.has(stack[stack.length - 1 - n]!)) n++;
      const ours = stack.lastIndexOf(id) >= stack.length - n;
      if (!ours) {
        closing.delete(id);
        return;
      }
      for (const c of stack.slice(-n)) closing.delete(c);
      void goBack(true, n);
    };
    closing.add(id);
    queued++;
    mark();
    setTimeout(left);
  };
}

/**
 * A screen's history entry (the sync flow's steps, YFhqmyzw): while `current()` names what's
 * showing, Back (the browser's, Android's) runs `back` for it instead of leaving the page; a new
 * name gets an entry of its own in place of the last. Not a layer: `closeLayers` (a link, a
 * notification) leaves the screen as it is. `back` returning false (busy) ignores that Back, and
 * any other pressed before the screen is on its entry again. Call from a component's script.
 */
export function screenEntry<K extends string>(
  current: () => K | null,
  back: (key: K) => boolean | void,
) {
  $effect(() => {
    const key = current();
    if (key === null) return;
    return untrack(() =>
      // (`further`: not on its entry yet after a Back it ignored)
      backEntry((further) => (further || back(key) === false ? 'stay' : undefined), false, false),
    );
  });
}

/** What `closeLayers` closes: the sheets, dialogs and viewers open now, the newest last */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
const layers = new Set<() => void>();
/** Those without a history entry that opened since the last navigation began (`navigationBegins`) */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
const since = new Set<() => void>();

/** A navigation begins: what's open now is from before it (`closeLayers`' `newer`). */
export const navigationBegins = () => since.clear();

/**
 * Closes every open sheet, dialog and viewer (`closeOnBack`, `backEntry`), for something opened
 * from outside them: a task's link, a notification. Their history entries are left in one go
 * (`back`), unless a navigation already took their place. Resolves once that has landed.
 *
 * `newer: false`: not what opened since the navigation began, for a Back, Forward or link that has
 * landed only now: Search opened right after a Back closed again by itself (wfgdxuBA).
 */
export function closeLayers(back = true, newer = true): Promise<void> {
  const entries = () => page.state.layers?.length ?? 0;
  const count = entries();
  const closes = (one: () => void) => newer || !since.has(one);
  for (const close of [...menus].filter(closes)) close();
  for (const dismiss of [...layers].reverse().filter(closes)) dismiss();
  const leave = (n: number) => (back && n ? goBack(true, n) : landed());
  // A Back on its way (a layer closed just before, leaving its entry: the drawer as a notification
  // comes in) may be leaving one of them: counted once it's landed (yraxUNMP).
  return backing ? backing.then(() => leave(entries())) : leave(count);
}

/** A layer without a history entry (not on a phone), for `closeLayers`; returns its `leave`. */
function without(close: () => unknown): () => void {
  const dismiss = () => {
    layers.delete(dismiss);
    since.delete(dismiss);
    if (close() === 'stay') layers.add(dismiss);
  };
  layers.add(dismiss);
  since.add(dismiss);
  return () => {
    layers.delete(dismiss);
    since.delete(dismiss);
  };
}

/** Open menus and popovers (`closeOnOutside`), which `closeLayers` closes too */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
const menus = new Set<() => void>();

/**
 * A menu or popover that `closeLayers` closes too (something opened from outside: a
 * notification), without a history entry or a part in Back. Call from a component's script.
 */
export function closeOnOutside(isOpen: () => boolean, close: () => void) {
  $effect(() => {
    if (!isOpen()) return;
    const dismiss = () => untrack(close);
    menus.add(dismiss);
    since.add(dismiss);
    return () => {
      menus.delete(dismiss);
      since.delete(dismiss);
    };
  });
}

/** Phone-sized, where Back closes sheets and dialogs first */
export const backCloses = () => matchMedia(PHONE).matches;

/**
 * Phones: Back (the gesture, Android's Back in the app) closes this sheet or dialog first, by
 * a `backEntry` while it's open. `entry`: whether it gets one (the phone drawer is a sheet up to
 * 767 px, a phone on its side). Call from a component's script. `close` returning 'stay' keeps it
 * open with its entry (`backEntry`): Back went a step back inside it, or it can't close now. It gets
 * true when `closeLayers` closes it, or another Back came before it was on its entry again.
 */
export function closeOnBack(
  isOpen: () => boolean,
  close: (outside: boolean) => unknown,
  entry: () => boolean = backCloses,
  /** The entry pushed once its first frame is drawn (`backEntry`'s `late`) */
  late = false,
) {
  let leave: (() => void) | null = null;

  $effect(() => {
    const open = isOpen();
    untrack(() => {
      if (open && !leave) {
        const closed = (outside: boolean) => {
          const own = leave;
          leave = null;
          const answer = close(outside);
          if (answer === 'stay') leave = own;
          return answer;
        };
        // Elsewhere without an entry, but closed by `closeLayers` all the same.
        leave = entry() ? backEntry(closed, late) : without(() => closed(true));
      } else if (!open && leave) {
        leave();
        leave = null;
      }
    });
  });

  // Gone while open (its part of the page went away).
  $effect(() => () => leave?.());
}

/**
 * Runs `open` once a sheet closed just before has left its history entry: one sheet opening
 * another (⋯ → Priority) would otherwise push its entry first, and leave the closed one's behind.
 */
export async function afterClose(open: () => void) {
  await tick();
  await new Promise((resolve) => setTimeout(resolve));
  await landed();
  open();
}

/**
 * Opens a sheet or dialog with an entry of its own (`closeOnBack`) right after one closed just
 * before, without waiting for that one's Back to land: its entry is pushed once it has
 * (`backEntry` waits for it). Search from the phone's Go to menu waited, and the page showed bare
 * between the menu's shade and the sheet's for as long as the WebView took to land the Back, up
 * to half a second on a busy phone (YNMvJjmV).
 */
export async function openAfterClose(open: () => void) {
  await tick();
  // The closed one's Back, queued by its `leave`, is on its way after this.
  await new Promise((resolve) => setTimeout(resolve));
  open();
}
