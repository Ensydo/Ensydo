import { untrack } from 'svelte';
import { beforeNavigate, goto, onNavigate } from '$app/navigation';
import { resolve } from '$app/paths';
import { navigating, page } from '$app/state';
import { setListLayout, trashTree } from '@ensydo/kernel';
import { PersistedState } from 'runed';
import { feedback, type Destination } from '#lib/feedback.svelte.js';
import { app } from '#lib/app.svelte.js';
import {
  afterClose,
  backCloses,
  backPending,
  closeLayers,
  goBack,
  inPlace,
  layerClosing,
  leavingEntry,
  navigationBegins,
  onLayer,
} from '#lib/back.svelte.js';
import { localDate } from '#lib/dates.js';
import { historyNudge } from '#lib/motion.svelte.js';
import { afterFirstFrame } from '#lib/calm.js';
import { m } from '#lib/i18n.js';
import { ui } from '#lib/ui.svelte.js';
import { lookOf, withLook, type ListLook, type ListLooks } from './list-looks.js';
import { isNotebook, presetLook, presetOf, syncedLooks, type Preset } from './notebooks.js';
import {
  isHistoryTab,
  isTab,
  isUpdatesTab,
  lastTab,
  parsePath,
  pathFor,
  rememberTab,
  settingsPath,
  viewPath,
} from '#lib/routes.js';
import type { Task } from '#lib/tasks.js';
import { revealTask, rowToMiddle } from './actions.svelte.js';
import { parseSettingsSection } from '#lib/components/app/settings/section-ids.js';
import { CONFIGURABLE, SPECIAL, VIEW_KEY, isTagView } from './views.js';
import { ViewTypePicks } from './view-type-picks.svelte.js';
import type { Workspace } from './workspace.svelte.js';

function readView(): string {
  try {
    const view = localStorage.getItem(VIEW_KEY) ?? '';
    // (Remembered by an older version.)
    if (!isTagView(view)) return view;
    localStorage.removeItem(VIEW_KEY);
  } catch {
    // Not remembered; fine.
  }
  return '';
}

/** Remembers the view shown on this device, unless it's a tag's (isTagView): then none. */
function keepView(view: string) {
  try {
    if (isTagView(view)) localStorage.removeItem(VIEW_KEY);
    else localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Not remembered; fine.
  }
}

/** The tools: the sidebar's head on desktop, the switcher on phones (Search isn't a view) */
export type Tool = 'tasks' | 'habits' | 'calendar' | 'updates' | 'history';
/** Which view is shown (a list, a smart view, a tag, a saved filter), kept in step with the URL. */
/** A view that isn't a list (the Notes view too, 1Gbh2nbZ) */
const isSpecial = (view: string) => SPECIAL.includes(view);

export class Navigation {
  readonly #ws!: Workspace;

  /** The list shown, or one of SPECIAL; remembered on this device. */
  chosen = $state<string>(readView());
  /**
   * Back or Forward is going to another view: it nudges (or the browser animates it), so the
   * list doesn't do its own switch on top (ListColumn).
   */
  historyMove = false;
  /** Search is a popup over the view shown, not a view of its own. */
  searching = $state(false);
  /** What the search starts with when it opens next (">move to " from M), then cleared. */
  searchText = '';
  /** Recomputed every minute, so "Today" moves on at midnight. */
  today = $state(localDate());
  /** The task view shown last (a list or a smart view): where the Tasks tool goes back to. */
  readonly lastTasksView = new PersistedState<string>('ensydo:last-tasks-view', '');
  /** A tag's view shown last in Tasks: kept only in this page, never in lastTasksView (isTagView). */
  #lastTagView = $state<string | null>(null);
  /**
   * Each list's layout and view options as this device shows them: chosen per device, so a phone
   * on a list doesn't turn the desktop's board into one, nor one member's choice another's.
   */
  readonly looks = new PersistedState<ListLooks>('ensydo:list-looks', {});
  /** View types picked here and still being saved */
  readonly #picks = new ViewTypePicks();
  /**
   * The looks as shown: a list's view type (list, board or notebook) is the user's, the same on
   * all their devices once picked (6zRmgfRH, `view.listLayouts`); the rest stays this device's.
   */
  readonly shownLooks = $derived(
    syncedLooks(this.looks.current, this.#picks.over(this.#view.listLayouts)),
  );

  /** The tag shown, for a "tag:<name>" view; it stays while it has no tasks left. */
  readonly tag = $derived(this.chosen.startsWith('tag:') ? this.chosen.slice(4) : null);
  /** The saved filter shown, for a "filter:<id>" view; gone (deleted) it falls back to the Inbox. */
  readonly savedFilter = $derived(
    this.chosen.startsWith('filter:')
      ? (this.#view.filters.find((f) => f.id === this.chosen.slice(7)) ?? null)
      : null,
  );
  /** Lists that can be opened: the archived ones too (from the Archive). */
  readonly shownLists = $derived([...this.#view.lists, ...this.#view.archivedLists]);
  /** Falls back to the Inbox when the chosen list is gone (deleted, or not synced yet). */
  readonly current = $derived(
    isSpecial(this.chosen) || this.tag || this.savedFilter
      ? this.chosen
      : (this.shownLists.find((l) => l.id === this.chosen)?.id ?? this.#view.inbox?.id),
  );
  readonly list = $derived(this.shownLists.find((l) => l.id === this.current) ?? null);
  /** The shown list's layout and view options on this device */
  readonly look = $derived(this.list ? lookOf(this.shownLooks, this.list) : null);
  /** The smart view shown that can be a board (Today, a tag's, a saved filter's, ...), by kind */
  readonly smartKind = $derived(
    this.list
      ? null
      : this.tag
        ? 'tag'
        : this.savedFilter
          ? 'filter'
          : this.current && CONFIGURABLE.includes(this.current)
            ? this.current
            : null,
  );
  /**
   * Where `looks` keeps the shown board's layout and column width on this device: a list's ID, a
   * smart view's `view:<kind>` (Sk7dTdLv); null for views that aren't boards.
   */
  readonly lookKey = $derived(
    this.list ? this.list.id : this.smartKind ? `view:${this.smartKind}` : null,
  );
  /**
   * The list shown is a notebook (1Gbh2nbZ) on this device (its Notebook preset):
   * only notes are made in it, the open one beside them.
   */
  readonly notebook = $derived(
    !!this.list && this.list.kind !== 'area' && isNotebook(this.shownLooks, this.list.id),
  );
  /** Whether the list `id` is a notebook on this device */
  isNotebook = (id: string | null | undefined) => isNotebook(this.shownLooks, id);
  /** The notebook layout (notes column, open note beside it): a notebook and the Notes view */
  readonly bookLayout = $derived(this.notebook || this.current === 'notes');
  /** New items are notes here, tasks can't be made: a notebook and the Notes view */
  readonly notesOnly = $derived(this.notebook || this.current === 'notes');
  /** A list's preset on this device (List, Board or Notebook), null elsewhere */
  readonly preset = $derived<Preset | null>(
    this.list && this.list.kind !== 'area' ? presetOf(this.shownLooks, this.list) : null,
  );
  /** Picks the shown list's preset (View options): its layout and that layout's defaults */
  choosePreset = (preset: Preset) => {
    const id = this.list?.id;
    if (!id) return;
    this.chooseLook(id, presetLook(preset, this.shownLooks[id]));
    this.pickViewType(id, preset);
  };
  /**
   * Keeps the view type picked for the list `id` in the user's own records, so their other devices
   * show it too (6zRmgfRH): only when a person picks, after the tap's first frame. Shown at once,
   * and until it's saved over what is (`ViewTypePicks`).
   */
  pickViewType = (id: string, type: Preset) => {
    const data = this.#ws.data;
    void this.#picks.pick(id, type, async () => {
      await afterFirstFrame();
      await data.edit(() => setListLayout(data.engine(), id, type));
    });
  };
  /** A board has no details pane: a card opens its details in a small card next to it. */
  readonly board = $derived(
    this.list
      ? this.look?.layout === 'board'
      : !!this.lookKey && this.looks.current[this.lookKey]?.layout === 'board',
  );
  /** The tool shown: the sidebar's head on desktop, the bottom bar on phones */
  readonly tool = $derived<Tool>(
    this.current === 'habits' || this.current === 'calendar'
      ? this.current
      : isUpdatesTab(this.current)
        ? 'updates'
        : isHistoryTab(this.current)
          ? 'history'
          : 'tasks',
  );

  // The URL shows the view and the task open in it, so it can be bookmarked and shared, and
  // Back/Forward go through the views (#lib/routes.ts). Opening a task replaces the entry.
  /** The view as the URL shows it: a known list, a special view or a tag, else nothing yet */
  readonly urlView = $derived(
    isSpecial(this.chosen) || this.tag || this.savedFilter
      ? this.chosen
      : this.shownLists.some((l) => l.id === this.chosen)
        ? this.chosen
        : this.chosen === '' && this.#view.inbox
          ? this.#view.inbox.id
          : null,
  );
  #wroteUrl = false;
  /** The last URL read that showed what's open (the view and the task) */
  #shown: string | null = null;
  /**
   * The URL the effect writing it last went to, until it has landed. State only for `data-writing`
   * (below): every other read is untracked, else the effects writing it would rerun on it.
   */
  #writing = $state<string | null>(null);
  /** Counts those writes: only the newest one's end clears `#writing` */
  #writes = 0;
  /** That write replaces the entry (a new entry, a phone's sheet, waits to land instead) */
  #writingReplace = false;
  /** The URL that write was made from: a Back or a link since, and it no longer says what's here */
  #writingFrom = '';
  /** A write in place that a newer one took over before it landed (it may still come in) */
  #superseded: string | null = null;
  /** The URL Settings opening or closing is being changed to in place, until it has landed */
  #placing: string | null = null;
  /** Counts those: an older one of the same URL, cut short, ends without clearing `#placing` */
  #placings = 0;
  /**
   * The URL as it last said what's open, and the view it stood for. A task's address in its own
   * list doesn't name the view: moved to another list meanwhile, it reads as that one's.
   */
  #said: { path: string; view: string } | null = null;
  /** Bumped when that landed after what's open changed again: the URL is written once more */
  #behind = $state(0);
  /** The URL has been written once */
  #started = $state(false);
  /**
   * The URL shows the view chosen (once it was written): from now on, show() sticks. Before, the
   * start URL or the remembered view would win over it (the Android app's shortcuts, cold).
   */
  readonly settled = $derived(
    this.#started &&
      this.urlView !== null &&
      page.url.pathname === this.#target(this.urlView, this.#ws.sel.selectedId),
  );
  /** The view was opened from the URL (a link or Back), not by the user in the app */
  #chosenFromUrl = false;
  /** The URL has a link the data doesn't have yet: it isn't overwritten meanwhile */
  #pending = $state(false);
  /** The last link said to be out of reach, so it's said once */
  #refused = '';
  /** A closed task's entry (`from`) being left by a Back of ours, until it lands; `to` its view */
  #leavingSheet = $state.raw<{ from: string; to: string } | null>(null);
  /**
   * Such a Back no longer waited for, as a task was opened since: once it lands it's still ours,
   * not the user closing that task (5Pc6Ajlu).
   */
  #lateBack: { from: string; to: string } | null = null;
  /**
   * A Back or Forward followed in its popstate, until the URL leaves the entry it was on (`from`).
   * `late`: it was `#lateBack`, landing there: the URL there is no link.
   */
  #landing: { from: string; late: string | null } | null = null;
  /** Bumped when the URL has waited for the sheets and dialogs closing to leave their entries */
  #layersLeft = $state(0);
  /** That wait still runs */
  #waiting = false;
  /** The URL waits for a sheet's or dialog's entry on top, until `page.state` is without it */
  #held = false;
  /** That entry is left for good: a sheet that stays open after a Back is on its entry again */
  #gone = false;
  /** A task's link being followed: `followLink` writes its history entries, the effects wait */
  #linking = $state(false);
  /**
   * A view chosen with nothing open whose URL waits (a menu's entry still being left): a task
   * opened in it meanwhile still gets an entry of its own on top of the view's (s3ZLXGYD).
   */
  #owedView: string | null = null;
  /**
   * A task opened from outside on a phone (an App Link, a new tab's link), waiting for its URL to
   * be written: then its list's entry goes under the task's, so Back closes it in its list.
   */
  #fromLink = $state<string | null>(null);
  /** The newest link `goToLink` opens, until its navigation has ended */
  #follows = $state.raw<object | null>(null);
  /** A link's navigation is on its way (`goToLink`'s, or a click SvelteKit's router took) */
  readonly #following = $derived(this.#follows !== null || navigating.type === 'link');
  /** What was open as it began: something chosen in the app since wins over the link */
  #followedFrom: { shown: number; task: string | null } | null = null;
  /** The URL the page started with, until another is read */
  #start: string | null = page.url.pathname;
  /**
   * The task the page started with a link to (oK7mVfLD), while it's open: its details arrive at
   * once (the phone's sheet already up, the list already at its row), no slide or glide.
   */
  arriving = $state<string | null>(null);

  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  /** Starts the effects; called once every part of the workspace exists. */
  init() {
    const ws = this.#ws;

    // On each minute's turn (local midnight is one), and at once when the page comes back: a
    // hidden or frozen page's timers stall, and a tap right after it's back would otherwise check
    // a habit in or date a task for yesterday (lMMd0Ihe).
    $effect(() => {
      let timer: ReturnType<typeof setTimeout>;
      const tick = () => {
        this.today = localDate();
        clearTimeout(timer);
        timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
      };
      const back = () => {
        if (document.visibilityState === 'visible') tick();
      };
      tick();
      document.addEventListener('visibilitychange', back);
      document.addEventListener('resume', back);
      window.addEventListener('pageshow', back);
      window.addEventListener('focus', back);
      return () => {
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', back);
        document.removeEventListener('resume', back);
        window.removeEventListener('pageshow', back);
        window.removeEventListener('focus', back);
      };
    });

    $effect(() => {
      if (this.current) rememberTab(this.current);
    });
    $effect(() => {
      const c = this.current;
      if (c && this.tool === 'tasks')
        untrack(() => {
          this.#lastTagView = isTagView(c) ? c : null;
          if (!isTagView(c) && this.lastTasksView.current !== c) this.lastTasksView.current = c;
        });
    });

    beforeNavigate(navigationBegins);
    // (Not in beforeNavigate: SvelteKit doesn't call it for a link followed while another
    // navigation is on its way, a new view's here. Before the writer below, which reads it.)
    // Each link anew: a second one may be followed before the first has ended.
    $effect(() => {
      void (navigating.type === 'link' ? navigating.to : this.#follows);
      this.#followedFrom = this.#following
        ? untrack(() => ({ shown: this.shown, task: ws.sel.selectedId }))
        : null;
    });

    // Back and Forward to another view: the pages nudge aside (navigation is instant otherwise).
    // Not to a task or sheet entry in the same view.
    onNavigate((n) => {
      if (n.type !== 'popstate' || !n.delta || !n.to) return;
      const { view, settings } = this.#read(n.to.url.pathname);
      // Back or Forward away from Settings closes them.
      if (settings === undefined && ui.settings) ui.settings = false;
      if (view === null) return;
      if ((view === '' ? (this.#view.inbox?.id ?? '') : view) === this.current) return;
      this.historyMove = true;
      void n.complete.finally(() => setTimeout(() => (this.historyMove = false)));
      return historyNudge(n.delta < 0, () => n.complete);
    });

    // Back or Forward on a phone within the view (an open task's entry left, or the task a link was
    // in come back to): what's open follows in the popstate itself, as the effect below would once
    // the URL has landed. SvelteKit's navigation first awaits its route's modules (a task of their
    // own even when loaded), and on a busy runner the card began closing 4–5 frames after the Back
    // (first-frame close-back and list-back; 164 ms of the close in the frame after). Only where
    // that effect does no more than this: a phone's card (never enlarged), nothing else open
    // over the view, no write or link of ours on its way. Until the URL leaves the entry, the
    // writer below waits (`#landing`): it would write it or go Back again.
    $effect(() => {
      const popped = () => {
        const path = location.pathname;
        // Our own Back from a closed task, over a second late on a busy phone: read as the user's,
        // it closed the task opened since. The effect below takes it (5Pc6Ajlu). Only where it
        // goes, and only once: the next one, or one that lands elsewhere, is the user's.
        const late = this.#lateBack;
        this.#lateBack = null;
        if (this.#landing) this.#landing.late = null;
        if (late && this.#samePlace(path, late.to)) {
          if (page.url.pathname !== path) this.#land(path);
          return;
        }
        const open = ws.sel.selectedId;
        if (!ws.shell.phone || !ws.shell.floatCard || ui.settings) return;
        if (page.state.expanded || ws.shell.expandedId) return;
        if (this.#linking || this.#fromLink !== null || !this.#wroteUrl || this.#pending) return;
        if (this.#start !== null) return;
        if (leavingEntry() || backPending() || this.#writing !== null || this.#landing) return;
        if (this.#leavingSheet) return;
        if (path === this.#shown || path === this.#superseded || path === this.#here()) return;
        const { view, task, unknown, settings } = this.#read(path);
        if (unknown || settings !== undefined || view === null || (!task && !open)) return;
        if ((view === '' ? (this.#view.inbox?.id ?? '') : view) !== this.chosen) return;
        this.#land();
        void closeLayers(false);
        if (task) {
          this.unfoldFor(task);
          // (Before it's opened: its card opens over its row.)
          if (task !== open) rowToMiddle(task);
        }
        ws.sel.selectedId = task;
        this.#shown = path;
      };
      addEventListener('popstate', popped);
      return () => removeEventListener('popstate', popped);
    });

    // Where the URL says to go: on start (unless it's "/": then where the user was last), and on
    // Back/Forward.
    $effect(() => {
      const path = page.url.pathname;
      if (path !== this.#start) this.#start = null;
      // Ours (`followLink`); not read again once it's done: what was opened or closed meanwhile wins.
      if (untrack(() => this.#linking)) return;
      const { view: v, task, unknown, settings } = untrack(() => this.#read(path));
      // Settings (a link, or Back/Forward to them): open on that section, over the view.
      if (settings !== undefined) {
        untrack(() => {
          // Ours; open already (Back between their sections is theirs, lib/back.svelte.ts); or
          // the app's own Back from Settings, landing on the link that opened them.
          // Or ours landing after they were closed again (Escape at once, on a slow device): not a
          // link, which opened them once more. The URL follows (`#placing`'s end; 8mE8rkBD).
          if (this.#here() === path || path === this.#placing) this.#shown = path;
          // (Not the URL of Settings just closed, read again before it follows: A2UeaoMz.)
          if (this.#here() === path || path === this.#shown || ui.settings || backPending()) return;
          this.#shown = path;
          ui.settingsSection = parseSettingsSection(settings);
          ui.settings = true;
        });
        return;
      }
      // A link to a task or list the data doesn't have (yet): read again as the data comes in,
      // and meanwhile leave the URL alone. Still nothing once the data is up to date: it isn't
      // shared with this user (or gone). Offline, there's no telling: the app just starts.
      if (unknown) {
        void this.#links;
        // Written by us: a task that isn't saved yet.
        if (untrack(() => this.#wroteUrl && this.#here() === path)) {
          this.#pending = false;
          return;
        }
        const offline = app.sync === 'offline' || app.sync === 'error';
        // Maybe a task completed long ago (cold, not read at start): read those in first.
        const cold = ws.data.loaded && !ws.data.coldAll;
        if (cold) untrack(() => void ws.data.loadCold('', 'link'));
        this.#pending = !ws.data.loaded || cold || (!app.syncedOnce && !offline);
        if (this.#pending || offline) return;
      } else this.#pending = false;
      untrack(() => {
        if (unknown) {
          if (this.#refused === path) return;
          this.#refused = path;
          feedback.warn({ key: 'link', message: m.link_no_access() });
          this.show(this.#view.inbox?.id ?? '');
          return;
        }
        const first = !this.#wroteUrl;
        if (v === null || (first && v === '' && !task)) return;
        // A closed sheet leaving its entry, as a view was chosen in it.
        if (leavingEntry()) return;
        // Ours landing, after what's open changed again: a task tapped and closed before its URL
        // was written (a busy phone). Not a link (that opened it again, A2UeaoMz): the URL follows.
        // (Or one a newer write took over: that one follows.)
        // Likewise Settings closed, and opened again before that URL landed (`#placing`).
        if (path === this.#superseded || (path === this.#placing && this.#here() !== path)) {
          this.#shown = path;
          return;
        }
        if (path === this.#writing) {
          this.#writing = null;
          this.#superseded = null;
          this.#shown = path;
          if (this.#here() !== path) this.#behind++;
          return;
        }
        const next = v === '' ? (this.#view.inbox?.id ?? '') : v;
        const late = path === this.#landing?.late;
        if (this.#here() === path) {
          this.#shown = path;
          return;
        }
        // The URL hasn't changed since it last showed what's open: that changed in the app (a
        // task closed, a view chosen) and the URL follows a moment later (the effect below; a
        // sheet's entry is left by a Back). Read now (the data changed meanwhile), it isn't a
        // link: going by it opened the task just closed again (A2UeaoMz).
        if (path === this.#shown) return;
        // Our Back from a closed task landing, after another was opened or a view chosen: not the
        // user's Back (read as one, it closed that task again, K81hM8VB). The URL follows below.
        // (Or one given up on, that landed after all: the writer looks again, for the task's entry.)
        const leaving = this.#leavingSheet;
        if (late || (leaving && path !== leaving.from && this.#here() !== leaving.to)) {
          this.#shown = path;
          if (late) this.#behind++;
          return;
        }
        // Somewhere new by a link: what was open over the view (Settings, a sheet) closes.
        ui.settings = false;
        // (Not what was opened meanwhile: the URL lands a moment after the Back or the link.)
        void closeLayers(false, false);
        if (next !== this.chosen) {
          this.chosen = next;
          this.#chosenFromUrl = true;
          if (next) keepView(next);
        }
        if (task) this.unfoldFor(task);
        const opened = task && task !== ws.sel.selectedId;
        // (Before it's opened: its card opens over its row.)
        if (opened && ws.shell.floatCard && !page.state.expanded) rowToMiddle(task);
        ws.sel.selectedId = task;
        this.#shown = path;
        // Back to a task a link was followed from: as it was, enlarged into the side panel too.
        if (task && page.state.expanded) ws.shell.expandedId = task;
        // A task's link (on start, Back/Forward): its card over its row in the middle of the
        // screen (above), not wherever the list happened to be scrolled; its details elsewhere (a
        // sheet, the side panel): its row (on a board, its column too).
        if (opened && !ws.shell.floatCard) {
          const arrive = path === this.#start;
          if (arrive) this.arriving = task;
          revealTask(task, 0, true, arrive ? { sheet: ws.shell.phone } : null);
        }
        // A task's link the page started with on a phone (not its own sheet entry come back
        // on a reload): Back closes it in its list rather than leaving the app.
        if (path === this.#start && task && ws.shell.phone && !page.state.sheet)
          this.#fromLink = task;
        this.#start = null;
      });
    });
    // Once another task is open, or none: what opens next comes as it always does.
    $effect(() => {
      if (this.arriving && ws.sel.selectedId !== this.arriving) this.arriving = null;
    });
    $effect(() => {
      const id = this.#fromLink;
      if (!id || !this.settled) return;
      this.#fromLink = null;
      untrack(() => void this.#listUnder(id));
    });
    // For tests: `data-linking` on <html> while a link's history entries are still to be written
    // (the list's under a start link's task, `followLink`'s). A Back meanwhile left the page as it
    // rewrote its entry, and Forward came back to the list without the task (X6k6EYGa); the e2e's
    // goBack and goForward wait for it.
    $effect(() => {
      const root = document.documentElement;
      if (this.#fromLink !== null || this.#linking) root.dataset.linking = '';
      else delete root.dataset.linking;
    });
    // For tests: `data-writing` while what's open is on its way into the URL. On a phone a task's
    // card shows as it's selected, its entry comes with that `goto` a moment later; a Back before
    // it left the entry under the card, which stayed open (Y5DYz1ES, H07TB7fT). The e2e's goBack
    // waits for it too.
    $effect(() => {
      const root = document.documentElement;
      if (this.#writing !== null) root.dataset.writing = '';
      else delete root.dataset.writing;
    });
    // A link to a list this user doesn't have (not shared with them, or deleted): say so, once
    // the data is up to date, and show the Inbox.
    $effect(() => {
      if (!ws.data.loaded || !app.syncedOnce || !this.chosen || this.urlView !== null) return;
      untrack(() => {
        // A task's link, its list's deletion synced only now: the task stays open.
        if (this.#chosenFromUrl && ws.sel.selectedId && this.#deleted(this.chosen)) {
          this.#chosenFromUrl = false;
          this.chosen = this.#view.inbox?.id ?? '';
          return;
        }
        // From a link; a remembered list that's gone (deleted on another device) just goes.
        if (this.#chosenFromUrl) feedback.warn({ key: 'link', message: m.link_no_access() });
        this.#chosenFromUrl = false;
        this.show(this.#view.inbox?.id ?? '');
      });
    });
    // What the user opened goes into the URL: a new view as a new entry, a task in place. On
    // phones the task sheet is an entry of its own, so Back (the gesture) closes it first; closed
    // in the app, that entry is left again.
    $effect(() => {
      if (!ws.data.loaded || this.urlView === null || this.#pending || this.#linking) return;
      void this.#behind;
      // Back or Forward followed in its popstate (above): until the URL has left the entry, it
      // still says what was open there.
      const { selectedId } = ws.sel;
      if (this.#landing) {
        if (page.url.pathname === this.#landing.from) return this.#owe(selectedId);
        this.#landing = null;
      }
      // Back first: a goto before it lands would put SvelteKit's history out of step.
      if (backPending()) return this.#owe(selectedId);
      // A link followed since the view was chosen (right after making a list): its URL is about to
      // land. A goto now dropped it, and the page stayed on the list. Settings keep their own way.
      const from = this.#following && !ui.settings ? this.#followedFrom : null;
      if (from && from.task === selectedId && from.shown === untrack(() => this.shown)) return;
      // Settings open but not there yet (their part still loading, `settingsAt`): the URL
      // waits for them. Written now it said the view's, and Settings closed as they read it.
      if (ui.settings && ui.settingsAt === null) return;
      void this.#layersLeft;
      const target = this.#target(this.urlView, selectedId);
      const settingsOpen =
        target !== pathFor(this.urlView, selectedId, this.#view.inbox?.id, this.#links);
      // Settings on a phone: their own entry first (Back closes them), then its URL.
      if (settingsOpen && backCloses() && !onLayer()) return;
      // While the closed task's entry is being left, this follows the URL: once it's gone, a task
      // opened meanwhile gets its own entry (else Back would leave the view).
      // A write in place still on its way (a task just opened, its URL not landed yet): the URL
      // is about to say that. Closed meanwhile, the URL is written again now (SvelteKit drops the
      // older navigation, or replaces it once it's in), not once it has landed: its task's address
      // stayed in the URL until then, and a reload meanwhile opened the closed task (3cGNy5oG).
      const here = this.#leavingSheet
        ? page.url.pathname
        : untrack(() =>
            this.#writing !== null && this.#writingReplace && page.url.href === this.#writingFrom
              ? this.#writing
              : page.url.pathname,
          );
      untrack(() => {
        const urlView = this.urlView;
        const phone = ws.shell.phone;
        const held = this.#held;
        this.#held = false;
        // (First: the closed task opened again meanwhile has the URL of the entry being left.)
        if (this.#leavingSheet) {
          if (here === this.#leavingSheet.from) return;
          this.#leavingSheet = null;
        }
        if (target === here) {
          this.#owedView = null;
          this.#wroteUrl = true;
          this.#started = true;
          this.#said = urlView === null ? null : { path: here, view: urlView };
          return;
        }
        const from = this.#read(here);
        // Settings opening or closing: in place, with the entry's sheets and dialogs.
        if (settingsOpen || from.settings !== undefined) {
          this.#wroteUrl = true;
          this.#started = true;
          this.#placing = target;
          const placing = ++this.#placings;
          void inPlace(resolve('/[...path]', { path: target.slice(1) })).finally(() => {
            if (this.#placings !== placing) return;
            this.#placing = null;
            // Landed after they were closed or opened again: written once more.
            if (page.url.pathname === target && this.#here() !== target) this.#behind++;
          });
          return;
        }
        const sameView =
          !this.#wroteUrl ||
          from.view === urlView ||
          (this.#said?.path === here && this.#said.view === urlView) ||
          (from.view === '' && urlView === this.#view.inbox?.id) ||
          from.view === null;
        // A new view from inside a sheet or dialog that closes with it (a search result, a list
        // in the drawer): it leaves its entry first, else the new view's entry would go on top
        // of it and Back come back to it, the view before showing under its URL. Likewise a task
        // closed right after a sheet on it: its Back took the sheet's entry instead of its own, and
        // the closed task's address stayed (AGvzrtMO). A task opened meanwhile waits with it.
        const sheetEntry = !!page.state.sheet;
        const { linked } = page.state;
        const closed = sheetEntry && sameView && !selectedId;
        const above = onLayer();
        if ((!sameView || closed || held) && (above || (held && !this.#gone))) {
          this.#owe(selectedId);
          this.#gone = false;
          // (One that stays open is waited for by `page.state` alone, below. Once a Back took its
          // entry, it may still go forward to it: what was typed in the search, tC557qOX.)
          if (!this.#waiting && (!held || !above || layerClosing())) {
            this.#waiting = true;
            const leaves = !above || layerClosing();
            void afterClose(() => {
              this.#waiting = false;
              this.#gone = leaves;
              this.#layersLeft++;
            });
          }
          this.#held = true;
          return;
        }
        this.#gone = false;
        this.#wroteUrl = true;
        this.#started = true;
        const owed = this.#owedView;
        this.#owedView = null;
        // A view chosen, then a task opened in it before the view's URL was written (on a slow
        // phone, while the menu's entry was being left): the view's entry, then the task's, so Back
        // only closes the task, as when it's opened later. (Not a search result: it opens the
        // task as it shows the view, and Back goes to the view before.)
        if (!sameView && phone && selectedId && owed !== null && owed === urlView) {
          this.#linking = true;
          const go = (path: string, replace: boolean, state: App.PageState) =>
            goto(resolve('/[...path]', { path: path.slice(1) }), { replace, reset: false, state });
          void go(this.#target(owed, null), false, {})
            .then(() => go(target, false, { sheet: true }))
            .finally(() => this.#linked());
          return;
        }
        // Closed: its entry is left (on desktop only one a link gave it, `followLink`). Not one a
        // link opened: Back from it would open the task the link was in, so it closes in place.
        if (closed && !linked) {
          const leaving = (this.#leavingSheet = { from: page.url.pathname, to: target });
          // (A Back that never lands, or on the same path, doesn't hold what's opened since. With
          // nothing opened it's only late, on a busy phone: let go, the writer went Back again.)
          const letGo = () => {
            if (this.#leavingSheet !== leaving) return;
            if (navigating.to || this.#here() === leaving.to) return void setTimeout(letGo, 500);
            this.#leavingSheet = null;
            this.#lateBack = leaving;
            // (One that never lands: the user's next Back is theirs again.)
            setTimeout(() => {
              if (this.#lateBack === leaving) this.#lateBack = null;
            }, 10_000);
          };
          setTimeout(letGo, 1500);
          // (The last closed task's Back still on its way leaves this one's entry, which took that
          // one's place: a second Back went on past the list.)
          // (After a Forward onto the entry of a sheet closed long before, that one lies on top of
          // the task's: both are left. One Back landed on the task's own, and the closed task's
          // address stayed, for a reload to open it again, r9nipAjU.)
          const over = page.state.layers?.length ?? 0;
          if (this.#lateBack?.to !== target) void goBack(false, 1 + over);
          return;
        }
        const opening = phone && sameView && !!selectedId && (sheetEntry || !from.task);
        const replace = sameView && !(opening && !sheetEntry);
        if (this.#writing !== null && this.#writingReplace) this.#superseded = this.#writing;
        this.#writing = target;
        this.#said = urlView === null ? null : { path: target, view: urlView };
        this.#writingReplace = replace;
        this.#writingFrom = page.url.href;
        const write = ++this.#writes;
        const options = {
          replace,
          reset: false,
          // Replacing the entry keeps the sheets and dialogs open on it (lib/back.svelte.ts).
          state: {
            ...(opening ? { sheet: true, ...(linked ? { linked } : {}) } : {}),
            ...(sameView && !(opening && !sheetEntry) && page.state.layers
              ? { layers: page.state.layers }
              : {}),
            // And the calendar's range shown here (calendar-page/history).
            ...(sameView && !(opening && !sheetEntry) && page.state.calendar
              ? { calendar: page.state.calendar }
              : {}),
          },
        };
        const done = () => {
          // Not an earlier write of the same URL that this one cut short: when it ended first,
          // this one landed as if from a link and opened a task closed meanwhile again (5WQTcSEn).
          if (this.#writes === write && this.#writing === target) {
            this.#writing = null;
            this.#superseded = null;
          }
        };
        const to = resolve('/[...path]', { path: target.slice(1) });
        // A new entry (a new view, a phone's sheet) in the tap: Back and the sheets' own entries
        // count on it being there (eoAHOVCm's try: an Escape on the phone's sheet went back past it).
        // On a phone too: there what's closing or opening animates on, and the navigation landing
        // a frame later fell into the motion as a frame it jumped in (card-ime, keyboard-late).
        if (!replace || phone) return void goto(to, options).finally(done);
        // In place, after the tap's first frame: SvelteKit's navigation was ~7–15 ms of a desktop's
        // open and close at 4× CPU (6qxV6akX; docs/development.md#a-tap-does-only-its-first-frame).
        // Meanwhile `#writing` says it's on its way (`here` above, `data-writing`): the effect
        // running again for the same URL writes nothing, for another one writes that, and this
        // one is dropped as no longer the newest. Dropped too after a Back or a link moved the URL
        // meanwhile, or an entry was put on top (a sheet's), or a Back is on its way: it would rewrite
        // the wrong entry. The effect then looks again.
        const fromUrl = this.#writingFrom;
        const fromState = page.state;
        void afterFirstFrame(() => {
          if (this.#writes !== write || this.#writing !== target) return;
          if (page.url.href !== fromUrl || page.state !== fromState || backPending()) {
            // (Only this one: an older write still on its way stays `#superseded`, else it
            // landed as if from a link and opened its task again, 5WQTcSEn.)
            this.#writing = null;
            this.#behind++;
            return;
          }
          void goto(to, options).finally(done);
        });
      });
      // (Read here to be run again once it changes.)
      if (this.#held) void page.state;
    });

    // A view a notification asked for (Today, the calendar): menus, sheets and dialogs open from
    // before close first.
    $effect(() => {
      const view = app.nativeView;
      if (!view || !this.settled) return;
      app.nativeView = null;
      untrack(() => this.fromOutside(() => this.show(view)));
    });

    // A task to show, e.g. one just saved from the share sheet.
    $effect(() => {
      const focus = app.focus;
      if (!focus) return;
      app.focus = null;
      // It may be cold (completed long ago, not read at start): read in first.
      void untrack(() => ws.data.include([focus.taskId])).then(() =>
        this.fromOutside(() => {
          // A habit's reminder or link opens it in its list, else in the Habits tool (HabitUi).
          if (focus.listId === 'habits') ws.habits.reveal(focus.taskId);
          else {
            this.show(focus.listId);
            this.unfoldFor(focus.taskId);
            ws.sel.selectedId = focus.taskId;
            // (After selectedId: a new selection lets the title's focus go.)
            if (focus.title) ws.sel.titleFocus = focus.taskId;
            if (focus.fromLink) this.#savedFromLink(focus.taskId, focus.fromLink);
          }
        }),
      );
    });
  }

  /**
   * Any page can open the app's /share link, so what it saved is shown (`what`), and one tap takes
   * it out again (osTSPFyK): to the Trash, as it opened with the caret in its title and may have
   * been written on since.
   */
  #savedFromLink(id: string, what: string) {
    const { data, sel } = this.#ws;
    feedback.undoable(
      m.share_saved(),
      () => {
        if (sel.selectedId === id) sel.selectedId = null;
        return data.edit(() => trashTree(data.engine(), id));
      },
      { short: m.undo_task_added(), detail: what },
    );
  }

  get #view() {
    return this.#ws.data.view;
  }

  get #links() {
    return this.#ws.data.view.links;
  }

  /**
   * The page has gone Back or Forward, its URL hasn't followed yet: the writer waits for it.
   * (A traversal that never lands, cancelled or to the same path, doesn't hold the writer.
   * One still on its way does, however long it takes: let go after a fixed 1.5 s, the writer
   * still saw the closed task's entry on a busy phone and went Back once more, out of the app.)
   */
  #land(late: string | null = null) {
    const landing = (this.#landing = { from: page.url.pathname, late });
    const letGo = () => {
      if (this.#landing !== landing) return;
      if (navigating.to) return void setTimeout(letGo, 250);
      this.#landing = null;
      this.#behind++;
    };
    setTimeout(letGo, 1500);
  }

  /** Whether both paths are the same view with nothing open (the Inbox is `/` too) */
  #samePlace(a: string, b: string) {
    if (a === b) return true;
    const [x, y] = [a, b].map((path) => this.#read(path));
    const view = (v: string | null) => (v === '' ? this.#view.inbox?.id : v);
    return !x!.task && !y!.task && x!.view !== null && view(x!.view) === view(y!.view);
  }

  /** Whether a list is in the trash: it can't be shown, a task of it opens over the Inbox. */
  #deleted = (listId: string) => this.#view.trashedLists.some((l) => l.id === listId);

  /** Where a path leads (`parsePath`) in the data now */
  #read(path: string) {
    return parsePath(path, this.#links, this.#deleted);
  }

  /** The path of what's shown now */
  #here() {
    return this.#target(this.chosen, this.#ws.sel.selectedId);
  }

  /** The path for a view and its open task, or Settings while they're open */
  /** The URL effect waits: a view chosen with no task open is owed its own entry (`#owedView`). */
  #owe(selectedId: string | null) {
    if (!selectedId && this.urlView !== null) this.#owedView = this.urlView;
  }

  #target(view: string, task: string | null) {
    if (ui.settings && ui.settingsAt !== null) return settingsPath(ui.settingsAt);
    return pathFor(view, task, this.#view.inbox?.id, this.#links);
  }

  /** The shown view's layout on this device, null for a view that's never a board */
  readonly layout = $derived<'list' | 'board' | null>(
    this.look
      ? this.look.layout
      : this.lookKey
        ? (this.looks.current[this.lookKey]?.layout ?? 'list')
        : null,
  );
  /** Shows the shown list or smart view as a list or a board, on this device (View options) */
  chooseLayout = (layout: 'list' | 'board') => {
    if (!this.lookKey) return;
    this.chooseLook(this.lookKey, { layout });
    // A list's is the user's (smart views' stay this device's).
    if (this.list) this.pickViewType(this.list.id, layout);
  };

  /**
   * Chooses a list's layout or view options on this device (the list record stays as it is), on
   * top of the look as shown (its synced view type in it: a change here isn't hidden by it).
   */
  chooseLook = (id: string, changes: ListLook) => {
    this.looks.current = withLook(this.looks.current, id, { ...this.shownLooks[id], ...changes });
  };

  /**
   * Counts show(): an action that shows its result once a write lands (a new list) shows it only
   * if nothing else was chosen meanwhile, the same view clicked again included (ZBXezSXv).
   */
  shown = 0;

  show = (id: string) => {
    this.shown++;
    this.chosen = id;
    this.#chosenFromUrl = false;
    this.#ws.sel.selectedId = null;
    keepView(id);
  };

  /**
   * A view's link (a list, a smart view, a tool's tab), for the sidebar's items and its tools:
   * real links, so they open in a new tab too (middle click, Ctrl/⌘+click, the browser's menu).
   */
  href = (view: string) =>
    resolve('/[...path]', { path: viewPath(view, this.#view.inbox?.id, this.#links).slice(1) });

  /** The view a tool opens (its link: `href`) */
  toolView = (t: Tool) => {
    if (t === 'tasks') {
      // (Remembered by an older version: a tab of History, or a tag's view.)
      if (this.#lastTagView) return this.#lastTagView;
      const last = this.lastTasksView.current;
      return last && !isTab(last) && !isTagView(last) ? last : (this.#view.inbox?.id ?? '');
    }
    if (t === 'updates' || t === 'history') {
      // Already there: For you, or the first tab. Missed reminders (the bell's number): For
      // you, which lists them first (klOFEV7b), not the tab shown last.
      const first = t === 'updates' ? 'updates' : 'completed';
      const missed = t === 'updates' && this.#ws.reminders.unseen.length > 0;
      return this.tool === t || missed ? first : lastTab(t);
    }
    return t;
  };

  selectTool = (t: Tool) => {
    if (t === 'tasks') {
      // Already there: the Inbox (on phones; on the desktop the sidebar has the lists).
      if (this.tool === 'tasks') {
        if (this.#ws.shell.phone) this.show(this.#view.inbox?.id ?? '');
        return;
      }
    }
    this.show(this.toolView(t));
  };

  /**
   * Where a task is shows, even when that's folded away: its section (and those of the tasks
   * it's inside), its parent's subtasks, or Completed. For a task opened from a link, search, a notification or Undo.
   */
  unfoldFor = (id: string) => {
    const { model, lists } = this.#ws;
    const tasks = this.#view.tasks;
    for (let t = tasks.get(id); t; t = t.parent ? tasks.get(t.parent) : undefined) {
      if (t.completedAt) model.showDoneIn(t.listId);
      if (t.section && lists.collapsed.current.includes(t.section))
        lists.toggleCollapsed(t.section);
      // A subtask: its parent's subtasks unfold.
      if (t.parent) this.#ws.act.unfold(t.parent);
    }
  };

  /**
   * "Show in …" after a task was moved (Undo's button): its list, scrolled to the task (unfolded
   * if its section or Completed was folded), which lights up once it's there; a batch moved, the
   * others light up with it.
   */
  follow = (to: Destination) => {
    this.show(to.listId);
    if (!to.taskId) return;
    for (const id of [to.taskId, ...(to.others ?? [])]) this.unfoldFor(id);
    revealTask(to.taskId, 0, true);
    for (const id of to.others ?? []) revealTask(id, 0, true);
  };

  /**
   * Shows something asked for from outside what's open (a notification, the activity card): first
   * Settings, sheets and dialogs close (on phones, Back would come back to them otherwise), then
   * `show` runs, once their history entries are left.
   */
  fromOutside = (show: () => void) => {
    ui.settings = false;
    void closeLayers().then(show);
  };

  /**
   * A link to a task in the one open (its title, description, a comment) followed: it opens as a
   * search result would, in an entry of its own, so Back comes back to the task the link was in,
   * open as it was (in place, in the sheet or the side panel, in its list), and Back again closes
   * that one. On desktop a task has no entry of its own (it replaces the view's), so the one the
   * link was in gets one first.
   */
  followLink = (task: Task) => {
    const { sel, shell } = this.#ws;
    const from = sel.selectedId;
    ui.settings = false;
    void closeLayers().then(async () => {
      if (!from || from === task.id || from !== sel.selectedId || !this.settled) {
        this.openFound(task);
        return;
      }
      this.#linking = true;
      try {
        const go = (target: string, state: App.PageState, replace = false) =>
          goto(resolve('/[...path]', { path: target.slice(1) }), { replace, reset: false, state });
        const { sheet, linked = 0, expanded } = page.state;
        const enlarged = shell.expandedId === from;
        const fromState = {
          sheet: true,
          ...(linked ? { linked } : {}),
          ...(enlarged ? { expanded: true } : {}),
        };
        const [view, fromPath] = [this.#target(this.chosen, null), this.#target(this.chosen, from)];
        // Shown at once; the URL follows.
        this.openFound(task);
        if (!sheet) {
          await go(view, {}, true);
          await go(fromPath, fromState);
        } else if (enlarged !== !!expanded) await go(fromPath, fromState, true);
        await go(this.#target(this.chosen, task.id), {
          sheet: true,
          linked: linked + 1,
          ...(shell.expandedId === task.id ? { expanded: true } : {}),
        });
      } finally {
        this.#linked();
      }
    });
  };

  /**
   * Opens a link to a list or view (in a title, a description, a comment): the URL goes there and
   * what's shown follows it. The URL effect leaves it alone meanwhile (`#following`).
   */
  goToLink = (path: string, replace = false) => {
    const following = (this.#follows = {});
    void goto(resolve('/[...path]', { path: path.slice(1) }), { replace }).finally(() => {
      if (this.#follows === following) this.#follows = null;
    });
  };

  /**
   * A link to a task opened from outside the app (the Android app's App Link): it opens as a
   * search result would, but on a phone Back closes it in its list, not back to the view before
   * (Q5GtYPRk).
   */
  openFromOutside = (task: Task) => {
    // The app's only entry so far (started by the link, cold): read as a start at the link.
    if (history.length === 1) return this.goFromOutside(`/t/${this.#links.taskCode(task.id)}`);
    ui.settings = false;
    void closeLayers().then(() => {
      this.openFound(task);
      if (this.#ws.shell.phone) this.#fromLink = task.id;
    });
  };

  /**
   * A link from outside the app read as the page's start URL would be: on a phone its list's
   * entry goes under the task's, and Back closes it in its list. For a task this device hasn't
   * read in yet or doesn't have, and for any link that started the app (the Android app's App Link,
   * cold): there the start view's entry (`/`, the Inbox) was the only one, and the task's sheet
   * went on top of it, so Back went to the Inbox (Jgnn4RNH). That entry is replaced by the link.
   * What was open over the view closes first; a link to what's shown already changes nothing else.
   */
  goFromOutside = (path: string) => {
    const only = history.length === 1;
    ui.settings = false;
    void closeLayers().then(() => {
      if (path === page.url.pathname) return;
      this.#start = path;
      this.goToLink(path, only);
    });
  };

  /**
   * The task's URL written, as a view's entry (a new view) or a sheet's (opened in the view shown,
   * nothing to do): a view's becomes its list's, and the task gets a sheet entry on top of it.
   */
  async #listUnder(id: string) {
    if (page.state.sheet || this.#ws.sel.selectedId !== id) return;
    this.#linking = true;
    try {
      const go = (target: string, state: App.PageState, replace = false) =>
        goto(resolve('/[...path]', { path: target.slice(1) }), { replace, reset: false, state });
      const state = page.state.expanded ? { expanded: true } : {};
      await go(this.#target(this.chosen, null), {}, true);
      await go(this.#target(this.chosen, id), { sheet: true, ...state });
    } finally {
      this.#linked();
    }
  }

  /**
   * Done writing entries while the URL effect waited: their URL shows what's open, so Back to the
   * one before (the task a link was in) is a move to read, not a stale URL (6FUn5wlN).
   */
  #linked() {
    this.#shown = page.url.pathname;
    this.#linking = false;
  }

  /**
   * A search result chosen: its list is shown with the task open, as if clicked there (the Inbox
   * for a list in the trash, which can't be shown: the task closed again, wSQVjkhz).
   */
  openFound = (task: Task) => {
    const { shell, sel } = this.#ws;
    // Found while a task was enlarged into the side panel: this one opens there too (showing
    // the list closes the one open first).
    const enlarged = !!shell.expandedId && shell.expandedId === sel.selectedId;
    this.show(this.#deleted(task.listId) ? (this.#view.inbox?.id ?? '') : task.listId);
    this.unfoldFor(task.id);
    // (Before it's opened: its card opens over its row, in the middle of the screen.)
    if (!enlarged && shell.floatCard) rowToMiddle(task.id);
    sel.open(task.id);
    if (enlarged) shell.expandedId = task.id;
    // Its details elsewhere (the side panel, a sheet, a floating card): its row in sight.
    if (!shell.floatCard) revealTask(task.id, 0, true);
  };
}
