<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { motionIn, motionOut, type Preset } from '#lib/motion/runtime/transitions.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import { MOTION } from '#lib/motion.svelte.js';
  import { app } from '#lib/app.svelte.js';
  import { placeBubble, seenArea, type BubblePlace } from '#lib/bubble-place.js';
  import { getStarted } from '#lib/get-started.svelte.js';
  import {
    BEATS,
    aboutTask,
    beatNumber,
    offerDue,
    oftenFor,
    type Beat,
    type Offer,
    type OfferFacts,
  } from '#lib/guide.js';
  import { guide } from '#lib/guide.svelte.js';
  import { m } from '#lib/i18n.js';
  import { parseQuickAdd } from '#lib/quickadd.js';
  import { revealTask } from '#lib/workspace/actions.svelte.js';
  import { addToTitle, keepTitleFocus, titleField } from '#lib/guide-title.js';
  import { typedKind } from '#lib/guide-typed.js';
  import { showcaseLists } from '#lib/showcase.js';
  import { touchOnly } from '#lib/pointer.js';
  import { inSight } from '#lib/tips.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import type { Task } from '#lib/tasks.js';
  import type { HabitOften } from '@ensydo/core';

  /**
   * The guide's bubble (lib/guide.ts, guide.svelte.ts): in minute 1 the beat's one line at what
   * it's about (the new task's Save, their task, its date button, its ⋯, its circle, then Routines
   * and Calendar in Browse or the sidebar's switch), with "n of 7" and Skip; in week 1 an offer with its button and No thanks. The tip bubble's look (TipBubble),
   * one at a time. It also feeds the guide what happens: a task added, opened, closed or gone.
   *
   * Edge cases it answers (X6hx668Y round 5): a task without a date (its When is the calendar
   * button, and the texts say where an undated task stays), the keyboard (the bubble keeps to what
   * can be seen and hides while it covers what it points at), the task out of sight (a "Show it"),
   * a reload or a closed card at When (back at the row), resizes and rotation (looked at again).
   * Beats dim the screen around what they point at until the first touch; the bubble is in the
   * accent (the user's pick on 2026-12-02, over ink or a plain card, and over a ring or nothing).
   */
  const { data, sel, nav, shell, habits, act, addBar } = getWorkspace();

  const GROW: Preset = {
    away: { ...REST, sx: 0.92, sy: 0.92 },
    inMs: MOTION.pop,
    outMs: MOTION.popOut,
    curve: CURVES.out,
  };
  const GO: Preset = { ...GROW, away: { ...REST, opacity: 0 } };
  const MARGIN = 12;
  /** The new task's title untouched this long: the bubble points at Save (not while typing) */
  const PAUSE_MS = 600;
  /** Offers wait for a calm screen: nothing touched for this long */
  const CALM_MS = 2500;
  /**
   * A new bubble waits until what it points at has stayed put (and uncovered) this long: a card
   * still opening, a sheet still closing, the list not drawn yet (X6hx668Y round 8: the When bubble
   * came while its card was still opening, the first one before the Inbox was drawn).
   */
  const SETTLE_MS = 450;
  /** A new beat's bubble comes no sooner than this after the beat began (one thing at a time) */
  const BEAT_GAP_MS = 700;
  /** Routines comes later: the tick's motion plays first (beside its Done note, not after it) */
  const AFTER_TICK_MS = 1400;
  /** A press on the date button or ⋯: what it opens has this long to show before the next beat may */
  const PRESS_WAIT_MS = 1500;

  // ── Feeding the guide ──

  // (MainApp begins it on a fresh start.) A first task that wasn't added here (another device
  // running the guide, an import) while it waits for one: it stops here (after a moment, so this
  // device's own add has moved it on first).
  $effect(() => {
    if (!getStarted.ready || !getStarted.facts) return;
    const tasks = getStarted.facts.tasks;
    return untrack(() => {
      if (!tasks || guide.beat !== 'add') return;
      const later = setTimeout(() => {
        // (The trashed task it was about still counts in the facts: not one from elsewhere.)
        const other = [...data.view.tasks.values()].some(
          (t) => t.kind === 'task' && !t.deletedAt && t.id !== guide.lostId,
        );
        if (other) guide.elsewhere();
      }, 2000);
      return () => clearTimeout(later);
    });
  });

  // Its task gone (trashed): back to adding one. A restart elsewhere mustn't wake an old beat here.
  // Back from the trash (Undo): on with it.
  $effect(() => {
    const id = guide.state?.taskId;
    const t = id ? data.view.tasks.get(id) : undefined;
    const lostId = guide.lostId;
    const back = lostId ? data.view.tasks.get(lostId) : undefined;
    const loaded = data.loaded;
    untrack(() => {
      guide.tidy();
      if (guide.beat && guide.beat !== 'add' && id && loaded && (!t || t.deletedAt)) guide.lost();
      else if (guide.beat === 'add' && back && !back.deletedAt) guide.found();
    });
  });

  // Opened and closed (the phone's sheet, the desktop's card or side panel). Already open when
  // the beat comes (added from the side panel): opened.
  let wasOpen: string | null = null;
  /** The When bubble was on screen while this card was open (closed before that: When waits) */
  let sawWhen = false;
  $effect(() => {
    const id = sel.selectedId;
    const beat = guide.beat;
    untrack(() => {
      if (id && (id !== wasOpen || beat === 'open')) guide.send({ type: 'opened', id });
      else if (!id && wasOpen) guide.send({ type: 'closed', saw: sawWhen });
      if (id !== wasOpen) sawWhen = false;
      wasOpen = id;
    });
  });

  // ── What the bubble shows ──

  interface Shown {
    key: string;
    anchor: HTMLElement | null;
    text: string;
    /** "2 of 5" (beats) */
    count?: string;
    /** The main button: Got it on a beat that waits for nothing, an offer's action */
    go?: { label: string; run: () => void };
    /** Placed below its anchor when there's room (When: above it would cover the title) */
    below?: boolean;
    /** The quiet button: Skip (beats), No thanks (offers) */
    quiet: { label: string; run: () => void };
    /** Date words to add to the new task's title (it has none yet) */
    tries?: string[];
  }

  const row = (id: string) => `main [data-testid=task][data-task-id="${CSS.escape(id)}"]`;
  const NEW_TITLE =
    '[data-testid=new-task-panel] [data-detail-title], [data-testid=new-task-card] [data-detail-title], [data-testid=new-task-sheet] [data-detail-title]';
  /** The new task's Save (the phone sheet's round send button, the desktop's Save) */
  const NEW_SAVE = ['new-task-panel', 'new-task-card', 'new-task-sheet']
    .flatMap((c) => [
      `[data-testid=${c}] [data-testid=detail-save]`,
      `[data-testid=${c}] [data-testid=draft-send]`,
    ])
    .join(', ');

  function skip() {
    guide.send({ type: 'skip' });
  }
  /** Got it, answering this beat only (a tap that closed the task card may have moved on) */
  const ok = (beat: Beat) => ({ label: m.got_it(), run: () => guide.send({ type: 'ok', beat }) });
  const skipButton = { label: m.guide_skip(), run: skip };

  /** The guide's task's When: its chip once it has a date, else the footer's calendar button */
  const OPEN_TASK =
    '[data-testid=task-detail]:not(:is([data-testid=new-task-card], [data-testid=new-task-panel], [data-testid=new-task-sheet]) *)';
  const WHEN = [
    '[data-testid=detail-when]',
    '[data-testid=detail-chips] button:has([data-testid=when-start])',
    'button[data-kind=start]',
  ]
    .map((x) => `${OPEN_TASK} ${x}`)
    .join(', ');

  const task = () => {
    const id = guide.state?.taskId;
    const t = id ? data.view.tasks.get(id) : undefined;
    return t && !t.deletedAt ? t : undefined;
  };
  const openText = () => (touchOnly() || shell.phone ? m.guide_open_touch() : m.guide_open_mouse());
  /** What the first task's title says so far, as a line (beat 1 at a new task) */
  function typedText(): string {
    const kind = guide.typed;
    return kind === 'undated'
      ? m.guide_typed_undated()
      : kind === 'dated'
        ? m.guide_typed_dated()
        : kind === 'repeats'
          ? m.guide_typed_repeats()
          : m.guide_add_typing();
  }
  const saveText = () => (touchOnly() || shell.phone ? m.guide_save_touch() : m.guide_save_mouse());
  const tryWords = () => [m.guide_try_1(), m.guide_try_2(), m.guide_try_3()];

  /**
   * EmptyGuide's line under the examples, with its date words, can be seen and tapped: not under
   * the new task's sheet or the keyboard (a short phone screen). Else the bubble says it.
   */
  function hintSeen(): boolean {
    const el = inSight('[data-testid=guide-hint-block]');
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const area = seenArea();
    if (r.top < area.top || r.bottom > area.bottom) return false;
    const x = r.left + r.width / 2;
    return [r.top + 4, r.bottom - 4].every((y) => {
      const at = document.elementFromPoint(x, y);
      return !!at && el.contains(at);
    });
  }

  /**
   * Their task isn't in the view shown (a date like "tomorrow" keeps it out of Today, another list
   * is open): where it is, pointed at, at once (the user, 2026-12-01: with no way on unless they
   * found it themselves). The phone bar's Inbox, or the sidebar's list; null when that isn't on
   * screen either (lostShown then says it in words, with Show it).
   */
  function whereShown(beat: Beat): Shown | null {
    const t = task();
    if (!t || document.querySelector(row(t.id))) return null;
    const list = data.view.lists.find((l) => l.id === t.listId);
    const inbox = !list || list.inbox;
    // Its list is the one shown (the row folded away, filtered, or not drawn yet): pointing at it
    // would be a dead end; lostShown's Show it unfolds it.
    if (nav.tool === 'tasks' && (nav.list?.id === t.listId || (inbox && nav.list?.inbox)))
      return null;
    // Phones: its place in the bar, if it has one (else Show it, lostShown); desktops: the sidebar.
    const at = shell.phone
      ? inSight(
          inbox
            ? '[data-nav-button^=slot-][data-inbox]'
            : `[data-nav-button^=slot-][data-list-id="${CSS.escape(t.listId)}"]`,
        )
      : inSight(
          inbox
            ? '[data-testid=list][data-inbox]'
            : `[data-testid=list][data-list-id="${CSS.escape(t.listId)}"]`,
        );
    if (!at) return null;
    const name = inbox ? m.list_inbox() : list.name;
    return {
      key: `${beat}-where`,
      count: m.start_progress({ done: beatNumber(beat), total: BEATS.length }),
      quiet: skipButton,
      anchor: at,
      text:
        touchOnly() || shell.phone
          ? m.guide_where_tap({ list: name })
          : m.guide_where_click({ list: name }),
    };
  }

  /** The beat's bubble, if what it's about is on screen now */
  function beatShown(beat: Beat): Shown | null {
    const count = m.start_progress({ done: beatNumber(beat), total: BEATS.length });
    const base = { key: beat, count, quiet: skipButton };
    const id = guide.state?.taskId ?? '';
    // The whole row: it's the row that opens it, not only its title (the user, 2026-12-01).
    const atRow = () => inSight(row(id));
    switch (beat) {
      case 'add': {
        const title = inSight(NEW_TITLE);
        if (title) {
          const undated = guide.typed === 'undated';
          // Typing (or nothing typed yet): the empty Inbox's line answers what's typed, right above
          // the new task (EmptyGuide); hidden under the sheet or the keyboard, the bubble at the
          // title says it. A pause with something typed: the bubble points at Save.
          if (!guide.draft?.trim() || Date.now() - typedAt < PAUSE_MS) {
            if (hintSeen()) return null;
            return {
              ...base,
              key: 'add-typing',
              anchor: title,
              text: typedText(),
              tries: undated ? tryWords() : undefined,
            };
          }
          // The line above the new task can't be seen (the keyboard, a short screen): the bubble
          // stays at the title, saying both (at Save it would sit on what's being written).
          if (!hintSeen())
            return {
              ...base,
              key: 'add-save',
              anchor: title,
              text: `${typedText()} ${m.guide_save_beside()}`,
              tries: undated ? tryWords() : undefined,
            };
          const save = inSight(NEW_SAVE);
          return save
            ? { ...base, key: 'add-save', anchor: save, text: saveText(), below: true }
            : null;
        }
        // At + (the empty Inbox's examples too), and back there whenever a new task closes unsaved.
        // (Round 6 hid it on the empty Inbox: it showed until the list was drawn, then went.)
        const add = inSight(shell.phone ? '[data-testid=fab-add]' : '[data-testid=sidebar-add]');
        // The first words of the app to someone new: a welcome (round 8); later, only where.
        return add
          ? { ...base, anchor: add, text: welcomed ? m.guide_add() : m.guide_welcome() }
          : null;
      }
      case 'open': {
        const r = atRow();
        return r ? { ...base, anchor: r, text: openText() } : whereShown(beat);
      }
      case 'when': {
        // Closed before the bubble showed, or after a reload: open it again, at its row.
        if (sel.selectedId !== id) {
          const r = atRow();
          return r
            ? { ...base, key: 'when-closed', anchor: r, text: openText() }
            : whereShown(beat);
        }
        const when = inSight(WHEN);
        if (!when) return null;
        const dated = !!task()?.start || !!task()?.someday;
        return {
          ...base,
          anchor: when,
          text: dated ? m.guide_when() : m.guide_when_undated(),
          go: ok(beat),
          below: true,
        };
      }
      case 'more': {
        if (sel.selectedId !== id) return null;
        const more = inSight(`${OPEN_TASK} [data-testid=detail-more]`);
        return more
          ? { ...base, anchor: more, text: m.guide_more(), go: ok(beat), below: true }
          : null;
      }
      case 'routines':
      case 'calendar': {
        // The sidebar's switch on desktop; on phones the bar's button when a slot opens it, else
        // Browse's row (they open Browse themselves, below).
        const value = beat === 'routines' ? 'habits' : 'calendar';
        const tool =
          (shell.phone && inSight(`[data-nav-button][data-value=${value}]`)) ||
          inSight(`[data-testid=tool-${value}]`);
        if (tool)
          return {
            ...base,
            anchor: tool,
            text: beat === 'routines' ? m.guide_routines() : m.guide_calendar(),
            // The end (the last Got it, or Skip): Browse, opened by the guide, closes with it.
            go:
              beat === 'routines'
                ? ok(beat)
                : {
                    label: m.got_it(),
                    run: () => (guide.send({ type: 'ok', beat }), closeBrowse()),
                  },
            quiet: { label: m.guide_skip(), run: () => (skip(), closeBrowse()) },
          };
        // Phones: first Browse itself, what's in it, and they open it (round 8: the guide opening
        // it taught nothing). (Desktop: the sidebar folded away, the bubble says where they are
        // after a moment, lostShown.)
        const browse = shell.phone ? inSight('[data-testid=fab-places]') : null;
        return browse
          ? { ...base, key: `${beat}-closed`, anchor: browse, text: m.guide_browse() }
          : null;
      }
      case 'finish': {
        const box = inSight(`${row(id)} [data-slot=checkbox]`);
        if (!box) return whereShown(beat);
        const repeats = !!task()?.repeat;
        return {
          ...base,
          anchor: box,
          text: repeats ? m.guide_finish_repeat() : m.guide_finish(),
          go: {
            label: m.guide_finish_later(),
            run: () => guide.send({ type: 'ok', beat: 'finish' }),
          },
        };
      }
    }
  }

  /** Make it a routine: the routine is made and the task trashed; one Undo takes both back */
  async function toRoutine(t: Task, often: HabitOften) {
    const id = await habits.fromTask(t.title, often);
    if (!id) return;
    await act.remove(t, { message: m.offer_routine_done(), undo: () => habits.unmake(id) });
  }

  function offerShown(o: Offer): Shown | null {
    const no = { label: m.offer_no(), run: () => guide.answered() };
    const done = (run: () => void) => () => {
      guide.answered();
      run();
    };
    switch (o.id) {
      case 'calendar': {
        const at = inSight(
          shell.phone ? '[data-testid=fab-places]' : '[data-testid=tool-calendar]',
        );
        return at
          ? {
              key: 'offer-calendar',
              anchor: at,
              text: m.offer_calendar(),
              go: { label: m.offer_calendar_go(), run: done(() => nav.selectTool('calendar')) },
              quiet: { label: m.got_it(), run: () => guide.answered() },
            }
          : null;
      }
      case 'routine': {
        const t = o.taskId ? data.view.tasks.get(o.taskId) : undefined;
        const at = o.taskId ? inSight(row(o.taskId)) : null;
        if (!t?.repeat || !at) return null;
        const repeat = t.repeat;
        return {
          key: 'offer-routine',
          anchor: at,
          text: m.offer_routine(),
          go: {
            label: m.offer_routine_go(),
            run: done(() => void toRoutine(t, oftenFor(repeat))),
          },
          quiet: no,
        };
      }
      case 'board': {
        const at = inSight('main [data-testid=view-options]');
        return at
          ? {
              key: 'offer-board',
              anchor: at,
              text: m.offer_board(),
              go: { label: m.offer_board_go(), run: done(() => nav.chooseLayout('board')) },
              quiet: no,
            }
          : null;
      }
      case 'lists': {
        const at = inSight(
          shell.phone
            ? '[data-testid=fab-places]'
            : '[data-testid=sidebar-new-row] :is([data-testid=sidebar-foot-new], [data-testid=sidebar-new])',
        );
        return at
          ? {
              key: 'offer-lists',
              anchor: at,
              text: m.offer_lists(),
              quiet: { label: m.got_it(), run: () => guide.answered() },
            }
          : null;
      }
    }
  }

  /** What the offers look at (only computed every few seconds while one may come) */
  function offerFacts(): OfferFacts {
    const lists = data.view.lists;
    const tourLists = new Set(
      Object.keys(app.synced.showcases.current).flatMap((id) => showcaseLists(lists, id)),
    );
    const shownList = nav.list;
    return {
      tasks: [...data.view.tasks.values()]
        .filter((t) => t.kind === 'task' && !t.completedAt && !t.deletedAt)
        .map((t) => ({
          id: t.id,
          listId: t.listId,
          done: !!t.completedAt,
          timed: !!t.start?.time || !!t.duration,
          repeat: t.repeat ?? null,
        })),
      inboxId: data.view.inbox?.id ?? null,
      ownLists: lists.filter(
        (l) => !l.inbox && l.kind === 'list' && !l.forRoutine && !tourLists.has(l.id),
      ).length,
      shown:
        shownList && shownList.kind === 'list' && !shownList.inbox
          ? {
              id: shownList.id,
              sections: lists.find((l) => l.id === shownList.id)?.sections.length ?? 0,
              board: nav.board,
              own: !tourLists.has(shownList.id),
            }
          : null,
      tourLists,
    };
  }

  let bubbleEl = $state<HTMLElement | null>(null);
  /** The bubble's width when it had to make room for a note (placeBubble's `avoid`) */
  let narrow = $state<{ key: string; width: number } | null>(null);
  let shown = $state<Shown | null>(null);
  let pos = $state<BubblePlace | null>(null);
  let lastInput = 0;
  /** When the new task's title last changed (typed, an example, a date word) */
  let typedAt = 0;
  let paused: ReturnType<typeof setTimeout> | undefined;
  /** Where the dim's hole goes: around the anchor, its corners concentric */
  let spot = $state<{ left: number; top: number; width: number; height: number; r: number } | null>(
    null,
  );
  /** The bubble the person touched the screen under: its dim lifts (it comes back with the next) */
  let lifted = $state<string | null>(null);
  /**
   * The note at the bottom (Done with its Undo): a bubble goes beside it, never over it. Its
   * visible island (the desktop's dock is a strip as wide as the pane), not while it's hidden (the
   * keyboard, a sheet over it) or leaving.
   */
  const avoidRects = () =>
    [...document.querySelectorAll<HTMLElement>('[data-testid=undo-dock]')]
      .filter(
        (el) => !el.inert && getComputedStyle(el).opacity !== '0' && !el.getAnimations().length,
      )
      .map((el) => (el.firstElementChild ?? el).getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0);
  /** The gap between the anchor and the dim's hole (its corners grow by as much) */
  const SPOT_PAD = 6;

  /** Something else is open over the screen (a menu, a dialog the anchor isn't in) */
  function covered(anchor: HTMLElement | null): boolean {
    // (Browse open for Routines and Calendar: its menu and scrim are what the bubble is about.)
    const browse = anchor?.closest('[data-testid=nav-menu-places]');
    // (A popover too: the date picker on desktop, opened from the When beat's own button.)
    const over = '[role=menu], [role=listbox], [role=alertdialog], [data-popover-content]';
    for (const el of document.querySelectorAll(over))
      if (!browse || !el.contains(anchor)) return true;
    if (document.querySelector('[data-testid=batch-bar], [data-add-demo]')) return true;
    if (!browse && document.querySelector('[data-testid=nav-scrim]')) return true;
    for (const d of document.querySelectorAll('[role=dialog]'))
      if (!anchor || !d.contains(anchor)) return true;
    return false;
  }

  /** Since when the beat's anchor is missing (it then shows unanchored, so Skip stays in reach) */
  let missingSince = 0;
  /** A beat's bubble without its anchor shows low in the middle after this long */
  const LOST_MS = 6000;
  /** …or this long when their task isn't in the view at all (and nothing points where it is) */
  const AWAY_MS = 1200;
  /** An offer covered this long (a menu, a dialog) is put away */
  let coveredSince = 0;

  /** The new task's title as typed, and what it says (parsed only when it changed) */
  function readDraft() {
    const field = guide.beat === 'add' ? titleField() : null;
    const draft = field ? field.value : null;
    if (draft === guide.draft) return;
    guide.draft = draft;
    guide.typed = typedKind(draft ? parseQuickAdd(draft) : null);
  }

  /** Looks again: the beat's or offer's anchor may have come or gone */
  function look() {
    if (document.visibilityState !== 'visible') return;
    let next: Shown | null = null;
    const beat = guide.beat;
    readDraft();
    if (beat !== beatWas) {
      // (Started again from Help: welcomed again.)
      if (beat === 'add' && !beatWas) welcomed = false;
      beatWas = beat;
      beatAt = Date.now();
    }
    if (beat) {
      next = beatShown(beat);
      if (next && covered(next.anchor)) next = null;
      else if (!next) {
        // Their task out of sight (another list, done, a closed card): after a while the bubble
        // shows without its point. Not on the empty Inbox, which is the first beat itself, nor
        // while typing (the keyboard may cover it).
        missingSince ||= Date.now();
        const typing = !!inSight(NEW_TITLE);
        // (Their task not in this view at all: said soon, there's nothing here to wait for.)
        const t = task();
        const away = !!t && aboutTask(beat) && !document.querySelector(row(t.id));
        const empty = beat === 'add' && !!inSight('[data-testid=empty-list]');
        const calm = !covered(null) && !empty && !typing;
        if (calm && Date.now() - missingSince > (away ? AWAY_MS : LOST_MS)) next = lostShown(beat);
      } else missingSince = 0;
      next = settled(next, beat);
      // Past the welcome: a task begun (an example, +), or the beat moved on.
      if (beat !== 'add' || next?.key.startsWith('add-')) welcomed = true;
    } else if (guide.offer) {
      next = offerShown(guide.offer);
      if (next && covered(next.anchor)) {
        coveredSince ||= Date.now();
        next = Date.now() - coveredSince > 3000 ? null : shown;
      } else coveredSince = 0;
      // The offer's thing left the screen: put away, may come again later.
      if (!next) guide.dismissed();
    }
    if (
      next?.key !== shown?.key ||
      next?.anchor !== shown?.anchor ||
      next?.text !== shown?.text ||
      next?.tries?.length !== shown?.tries?.length
    )
      shown = next;
    else place();
  }

  /** The beat on screen at the last look, and since when (its bubble waits a moment, settled) */
  let beatWas: Beat | null = null;
  let beatAt = 0;
  /** The guide's end in Browse: Browse closes with it, so Get started and the last note show */
  function closeBrowse() {
    if (
      shell.phone &&
      document.querySelector('[data-testid=nav-menu-places], [data-testid=nav-menu-cell]')
    )
      document.querySelector<HTMLElement>('[data-testid=nav-scrim]')?.click();
  }

  /** The new bubble waiting to settle: its key, where its anchor was and since when */
  let cand: { key: string; rect: string; since: number } | null = null;
  /** The bubble whose anchor was pressed: it stays away (the press did what it said) */
  let pressed: string | null = null;
  /** When: a press that did nothing (a scroll begun on the row) lets it back after a moment */
  let pressedAt = 0;
  const PRESSED_MS = 1200;
  /** A press on the date button or ⋯ (what it opens comes, then goes) and whether it came */
  let pressAt = 0;
  let pressCovered = false;
  /** Menus, pickers and dialogs open at that press (the open task's own sheet among them) */
  let pressBase = 0;
  const overlays = () =>
    document.querySelectorAll(
      '[role=menu], [role=listbox], [role=dialog], [role=alertdialog], [data-popover-content]',
    ).length;
  let later: ReturnType<typeof setTimeout> | undefined;
  /** The first bubble (the welcome at +) was answered: later ones at + only say where */
  let welcomed = false;

  /** Same kind of bubble (the add beat's lines change as they type: no wait between them) */
  const family = (k: string) => (k.startsWith('add') ? 'add' : k);

  /**
   * A beat's bubble as it may show now: not while what a press opened is still to come or on
   * screen, not the one whose anchor was pressed, and a new one only once its anchor stays put.
   */
  function settled(next: Shown | null, beat: Beat): Shown | null {
    const now = Date.now();
    if (pressAt) {
      const over = overlays() > pressBase;
      pressCovered ||= over;
      if (over || (!pressCovered && now - pressAt < PRESS_WAIT_MS)) {
        cand = null;
        lookLater(150);
        return null;
      }
      pressAt = 0;
      pressCovered = false;
    }
    if (!next || next.key !== pressed || now - pressedAt > PRESSED_MS) pressed = null;
    if (!next || pressed || (shown && family(shown.key) === family(next.key))) {
      cand = null;
      return pressed ? null : next;
    }
    const r = next.anchor?.getBoundingClientRect();
    const rect = r ? [r.left, r.top, r.width, r.height].map(Math.round).join() : '';
    if (cand?.key !== next.key || cand.rect !== rect) cand = { key: next.key, rect, since: now };
    const gap = beat === 'routines' ? AFTER_TICK_MS : BEAT_GAP_MS;
    const at = Math.max(cand.since + SETTLE_MS, beatAt + gap);
    if (now >= at) {
      cand = null;
      return next;
    }
    lookLater(Math.min(at - now, 150));
    return null;
  }
  function lookLater(ms: number) {
    clearTimeout(later);
    later = setTimeout(look, ms);
  }

  /** Their task's list shown and its row brought into sight (it was added elsewhere, or moved) */
  function showTask(id: string, listId: string) {
    nav.show(listId);
    nav.unfoldFor(id);
    revealTask(id, 0, true);
  }

  /**
   * A beat whose anchor isn't on screen: its line, low in the middle, with Skip. Their task in
   * another list than the one shown: where it is, and Show it.
   */
  function lostShown(beat: Beat): Shown {
    const count = m.start_progress({ done: beatNumber(beat), total: BEATS.length });
    const t = task();
    // Its row is here, only scrolled off: brought into sight in place.
    if (t && (beat === 'open' || beat === 'finish') && document.querySelector(row(t.id)))
      return {
        key: `${beat}-away`,
        anchor: null,
        text: beat === 'open' ? openText() : m.guide_finish(),
        count,
        go: { label: m.guide_show(), run: () => revealTask(t.id, 0, true) },
        quiet: skipButton,
      };
    if (t && aboutTask(beat) && !document.querySelector(row(t.id))) {
      const list = data.view.lists.find((l) => l.id === t.listId);
      const name = !list || list.inbox ? m.list_inbox() : list.name;
      return {
        key: `${beat}-lost`,
        anchor: null,
        text: m.guide_lost({ list: name }),
        count,
        go: { label: m.guide_show(), run: () => showTask(t.id, t.listId) },
        quiet: skipButton,
      };
    }
    const texts: Record<Beat, () => string> = {
      add: () => m.guide_add(),
      open: openText,
      when: () => (sel.selectedId === guide.state?.taskId ? m.guide_when_undated() : openText()),
      more: () => m.guide_more(),
      finish: () => m.guide_finish(),
      routines: () => (shell.phone ? m.guide_browse() : m.guide_tools_desktop()),
      calendar: () => (shell.phone ? m.guide_browse() : m.guide_tools_desktop()),
    };
    return {
      key: beat,
      anchor: null,
      text: texts[beat](),
      count,
      go: beat === 'add' || beat === 'open' ? undefined : ok(beat),
      quiet: skipButton,
    };
  }

  function lookForOffer() {
    if (guide.offer || !guide.offersAllowed || Date.now() - lastInput < CALM_MS) return;
    const o = offerDue(offerFacts(), (id) => guide.seen(id));
    if (o && offerShown(o) && !covered(null)) guide.show(o);
  }

  /**
   * Beats and a shown offer: looked at again after what changes the screen (a task opened, added
   * or moved, another view, a card or sheet), after the frame, plus a slow beat for what nothing
   * says (an animation ending). Only while one is on: the DOM reads can't move off the main
   * thread, and a pass is a handful of querySelector calls.
   */
  let pending = 0;
  function lookSoon() {
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      setTimeout(look, 0);
    });
  }
  $effect(() => {
    if (!guide.beat && !guide.offer) {
      shown = null;
      missingSince = 0;
      return;
    }
    void [sel.selectedId, data.view.tasks, nav.current, nav.list, shell.quickAdd, addBar.newCard];
    untrack(lookSoon);
  });
  $effect(() => {
    if (!guide.beat && !guide.offer) return;
    const timer = setInterval(look, 1000);
    return () => clearInterval(timer);
  });

  // Offers: looked for every 10 s while one may still come (a pass ends at once unless one may
  // show now) (the first week after minute 1).
  $effect(() => {
    if (!guide.offersLeft) return;
    const timer = setInterval(lookForOffer, 10_000);
    const first = setTimeout(lookForOffer, 5000);
    return () => {
      clearInterval(timer);
      clearTimeout(first);
    };
  });

  function place() {
    if (!shown || !bubbleEl) return;
    const anchor = shown.anchor;
    const r = anchor?.getBoundingClientRect() ?? null;
    // (Read back from a local: the effect that runs this mustn't depend on what it writes.)
    const at = placeBubble(
      r,
      bubbleEl.offsetWidth,
      bubbleEl.offsetHeight,
      seenArea(),
      MARGIN,
      shown.below,
      avoidRects(),
    );
    // Made narrower to fit beside a note: kept so (it doesn't widen and jump as the note goes).
    if (at?.width && (narrow?.key !== shown.key || at.width < narrow.width))
      narrow = { key: shown.key, width: at.width };
    if (narrow && narrow.key !== shown.key) narrow = null;
    pos = at;
    if (shown.key === 'when') sawWhen ||= !!at;
    // The dim's hole: around a beat's anchor (the first one at + too, the user 2026-12-01), not
    // while typing, not for offers.
    if (!r || !at || !untrack(() => guide.beat) || shown.key.startsWith('add-'))
      return void (spot = null);
    const radius = parseFloat(getComputedStyle(anchor!).borderTopLeftRadius) || 0;
    spot = {
      left: Math.round(r.left - SPOT_PAD),
      top: Math.round(r.top - SPOT_PAD),
      width: Math.round(r.width + 2 * SPOT_PAD),
      height: Math.round(r.height + 2 * SPOT_PAD),
      r: Math.round(radius + SPOT_PAD),
    };
  }
  $effect(() => {
    if (shown && bubbleEl) untrack(place);
    else {
      pos = null;
      spot = null;
      narrow = null;
    }
  });
  // Narrowed beside a note: placed again at its new height.
  $effect(() => {
    if (!narrow) return;
    const frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  });

  const dimmed = $derived(!!spot && !!shown && lifted !== shown.key && !!guide.beat);
  // A note at the bottom (the tick's Done with its Undo) stays over the dim, so its Undo can be
  // seen and reached (the user, 2026-12-01: Routines mustn't wait for the note to go).
  $effect(() => {
    if (!dimmed) return;
    const html = document.documentElement;
    html.dataset.guideDim = '';
    return () => delete html.dataset.guideDim;
  });

  /** The bubble's colours: the accent (the user's pick, 2026-12-02) */
  const tone = {
    box: 'bg-primary text-primary-foreground',
    count: 'text-primary-foreground/75',
    quiet:
      'text-primary-foreground/90 hover:bg-primary-foreground/10 [--focus-color:color-mix(in_oklab,var(--primary-foreground)_60%,transparent)]',
    go: 'bg-primary-foreground text-primary [--focus-color:color-mix(in_oklab,var(--primary-foreground)_60%,transparent)]',
    arrow: 'bg-primary',
  };

  onMount(() => {
    // The end's note: Get started is in the Inbox (and Today), so from elsewhere it takes them there.
    guide.toStart = {
      show: () => nav.show(data.view.inbox?.id ?? ''),
      here: () => nav.tool === 'tasks' && (!!nav.list?.inbox || nav.current === 'today'),
    };
    const down = (e: Event) => {
      lastInput = Date.now();
      if (shown) lifted = shown.key;
      const t = e.target as Node;
      if (!shown || bubbleEl?.contains(t)) return;
      const beat = guide.beat;
      const onAnchor = !!shown.anchor?.contains(t);
      // A press on what a beat's bubble points at: it goes at once (round 8: Save's bubble rode
      // down with the closing sheet). Not Routines and Calendar: their click ends the guide.
      // (Nor the title the add beat's lines sit at: tapping into it is typing, not answering.)
      const title = !!shown.anchor?.matches(NEW_TITLE);
      if (beat && onAnchor && !title && !/^(routines|calendar)$/.test(shown.key)) {
        if (shown.key === 'add') welcomed = true;
        // The date button or ⋯ answers its beat; the next waits for its picker or menu to come
        // and go (round 8: "Tick the circle" showed over the ⋯ menu as it opened).
        if ((beat === 'when' || beat === 'more') && shown.key === beat) {
          guide.send({ type: 'ok', beat });
          pressAt = Date.now();
          pressCovered = false;
          pressBase = overlays();
        }
        pressed = shown.key;
        pressedAt = Date.now();
        shown = null;
        lookLater(150);
      }
      // An offer is put away by any other tap.
      else if (guide.offer && !onAnchor) guide.dismissed();
    };
    // Routines or Calendar opened from what the bubble points at (a click: not a touch that
    // scrolls Browse, and Enter on the link too): they're off to look, the guide is done.
    const clicked = (e: Event) => {
      if (shown && (shown.key === 'routines' || shown.key === 'calendar'))
        if (shown.anchor?.contains(e.target as Node)) guide.send({ type: 'went' });
    };
    const key = (e: KeyboardEvent) => {
      lastInput = Date.now();
      if (shown && e.key !== 'Shift') lifted = shown.key;
      if (e.key === 'Escape' && guide.offer) guide.dismissed();
    };
    // The title typed in: the line answers it at once (no frame's wait for the next look).
    const typed = (e: Event) => {
      if (guide.beat === 'add' && e.target === titleField()) {
        // (An example or a date word, written in by the guide: whole already, Save at once.)
        typedAt = e.isTrusted ? Date.now() : 0;
        readDraft();
        lookSoon();
        // (After the pause: the bubble at Save.)
        clearTimeout(paused);
        paused = setTimeout(lookSoon, PAUSE_MS + 50);
      }
    };
    // Rotated, resized, the keyboard up or down: the anchors may have changed with the layout.
    const resized = () => {
      place();
      lookSoon();
    };
    // Scrolls place it once a frame (a scroll fires many times per frame on some devices).
    let scrolled = 0;
    const scroll = () => {
      scrolled ||= requestAnimationFrame(() => {
        scrolled = 0;
        place();
      });
    };
    const vv = window.visualViewport;
    const vk = (navigator as Navigator & { virtualKeyboard?: EventTarget }).virtualKeyboard;
    addEventListener('pointerdown', down, true);
    addEventListener('click', clicked, true);
    addEventListener('keydown', key, true);
    addEventListener('input', typed, true);
    addEventListener('resize', resized);
    addEventListener('scroll', scroll, true);
    vv?.addEventListener('resize', resized);
    vv?.addEventListener('scroll', scroll);
    // The keyboard rising over the page (it overlays while a new task's sheet primed it): neither
    // the window nor the visual viewport says so.
    vk?.addEventListener('geometrychange', resized);
    return () => {
      removeEventListener('pointerdown', down, true);
      removeEventListener('click', clicked, true);
      removeEventListener('keydown', key, true);
      removeEventListener('input', typed, true);
      removeEventListener('resize', resized);
      removeEventListener('scroll', scroll, true);
      vv?.removeEventListener('resize', resized);
      vv?.removeEventListener('scroll', scroll);
      vk?.removeEventListener('geometrychange', resized);
      cancelAnimationFrame(scrolled);
      clearTimeout(paused);
      clearTimeout(later);
      guide.toStart = null;
      guide.draft = null;
      guide.typed = 'empty';
    };
  });
</script>

{#if dimmed}
  <!-- The dim around what the bubble points at: its hole is the anchor plus a gap, corners
       concentric. It never takes a tap: everything under it works as before. -->
  <div
    class="pointer-events-none fixed z-(--z-toast)"
    style:left="{spot?.left ?? 0}px"
    style:top="{spot?.top ?? 0}px"
    style:width="{spot?.width ?? 0}px"
    style:height="{spot?.height ?? 0}px"
    style:border-radius="{spot?.r ?? 0}px"
    style:box-shadow="0 0 0 200vmax var(--scrim)"
    aria-hidden="true"
    data-testid="guide-spot"
    in:motionIn={{ preset: GO }}
    out:motionOut={{ preset: GO }}
  ></div>
{/if}

{#if shown}
  {@const below = pos?.below ?? false}
  <aside
    bind:this={bubbleEl}
    class={[
      tone.box,
      'fixed z-(--z-toast) flex w-[min(17rem,calc(100vw-1.5rem))] flex-col gap-1.5 rounded-sheet p-1.5 text-sm shadow-lg',
    ]}
    style:left="{pos?.left ?? 0}px"
    style:top="{pos?.top ?? 0}px"
    style:width={narrow && narrow.key === shown.key ? `${narrow.width}px` : undefined}
    style:visibility={pos ? 'visible' : 'hidden'}
    style:transform-origin={pos && pos.arrow < 0
      ? '50% 100%'
      : `${pos?.arrow ?? 0}px ${below ? '0%' : '100%'}`}
    aria-live="polite"
    data-testid="guide"
    data-keeps-card
    data-guide={shown.key}
    in:motionIn={{ preset: GROW }}
    out:motionOut={{ preset: GO }}
  >
    {#if (pos?.arrow ?? 0) >= 0}<span
        class={[
          tone.arrow,
          'absolute size-3 rotate-45 rounded-xs',
          below ? '-top-1.5' : '-bottom-1.5',
        ]}
        style:left="{(pos?.arrow ?? 0) - 6}px"
        aria-hidden="true"
      ></span>{/if}
    <p class="px-2 pt-1.5 leading-snug text-balance">{shown.text}</p>
    {#if shown.tries}
      <div class="flex flex-wrap gap-1 px-1">
        {#each shown.tries as word (word)}
          <button
            type="button"
            class={[tone.quiet, 'rounded-md min-h-9 px-2 text-xs font-medium focus-ring']}
            data-testid="guide-try"
            onpointerdown={keepTitleFocus}
            onclick={() => addToTitle(word)}>+ {word}</button
          >
        {/each}
      </div>
    {/if}
    <div class="flex items-center gap-1">
      {#if shown.count}<span
          class={[tone.count, 'me-auto ps-2 text-xs tabular-nums']}
          data-testid="guide-count">{shown.count}</span
        >{:else}<span class="me-auto"></span>{/if}
      <button
        type="button"
        class={[tone.quiet, 'rounded-md min-h-9 px-2.5 text-xs font-medium focus-ring']}
        data-testid="guide-quiet"
        onclick={shown.quiet.run}>{shown.quiet.label}</button
      >
      {#if shown.go}<button
          type="button"
          class={[tone.go, 'rounded-md min-h-9 px-3 text-xs font-semibold focus-ring']}
          data-testid="guide-go"
          onclick={shown.go.run}>{shown.go.label}</button
        >{/if}
    </div>
  </aside>
{/if}

<style>
  /* Over the guide's dim (z-toast), its bubble's level: the Done note and its Undo stay seen */
  :global(html[data-guide-dim] [data-testid='undo-dock']) {
    z-index: calc(var(--z-toast) + 1);
  }
</style>
