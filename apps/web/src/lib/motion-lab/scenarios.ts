/**
 * The motion lab's demo data and scenarios (the /motion playground, `pnpm motion:check`; see
 * docs/motion.md). The same data is seeded for every scenario, so a scenario only
 * says where to look (list, screen size, settings) and which task the motion is about.
 */

import type { ListLook } from '#lib/workspace/list-looks.js';

/** What is done to the scenario's task, by the playground's buttons or the check's real input */
export type MotionAction =
  /** The open task's checklist: ticks its first open line (it moves to Completed) */
  | 'checklist-check'
  /** The open task's checklist: its Completed heading, folding the ticked lines open or away */
  | 'checklist-fold'
  /** The open task's checklist: its first open line dragged below the second, by the grip at
   * its right (held first where there's none: touch) */
  | 'checklist-drag'
  /** Clicks (taps) the task's row: it opens in place */
  | 'open'
  /** Escape */
  | 'close-escape'
  /** Save: the bottom bar's while a task is open in place on a phone, the card's on a desktop
   * (W53piEAC): it closes, the bar turning back into its own */
  | 'close-save'
  /** A click beside the tasks */
  | 'close-outside'
  /** The phone's Back (phones only: on desktop, opening a task adds no history entry, so Back
   * leaves the page) */
  | 'close-back'
  /** Clicks another row while the task is open */
  | 'switch'
  /** Closes the open task (phones: Back, desktop: Escape) and taps its title again while the
   * card is still closing */
  | 'close-reopen'
  /** A tap on the task's row's title (its card's while there's no row): the second half of
   * `close-reopen` */
  | 'tap-title'
  /** Opens it and closes it again while it's still opening (phones: Back, desktop: Escape) */
  | 'open-close'
  /** Closes the open task and taps the scenario's `other` row while the card is still closing */
  | 'close-switch'
  /** The + button (desktop: N), then writes one of the scenario's `newTitles` in the new task's card */
  | 'new'
  /** Desktop: I, a new task for the Inbox in a card floating over the page, which darkens */
  | 'new-inbox'
  /** Enter in the new task's title: it's added */
  | 'add-enter'
  /**
   * The filter bar's Tags chip, then the scenario's `filterTag` in its menu (a sheet on phones),
   * which then closes: its tasks only, or all again
   */
  | 'filter-tag'
  /** (filter-tag's second step) The `filterTag` in the open Tags menu */
  | 'filter-tag-pick'
  /** (filter-tag's last step) Escape: the Tags menu closes */
  | 'filter-tag-close'
  /** The filter bar's Completed chip: done tasks in their places, in a section, hidden */
  | 'filter-done'
  /** Phones: taps the bar's Search button: its card opens (the bar grows into it) */
  | 'menu-go'
  /** Phones: taps the bar's Browse button: the sidebar's card */
  | 'menu-places'
  /** Phones: taps the list header's View button: the bar grows into the View card */
  | 'menu-view'
  /** Phones: holds the bar's first slot: its card (the places it can open) comes up */
  | 'slot-hold'
  /** Phones: taps the open card's button again: it closes (Search's opens the search sheet) */
  | 'menu-again'
  /** Phones: taps another button while a card is open: the card turns into its card */
  | 'menu-other'
  /** Phones: a tap above the open menu: it closes */
  | 'menu-outside'
  /** Phones: the open card pulled down a little by its grip and let go: it springs back open */
  | 'menu-pull-back'
  /** Phones: the open card pulled most of the way down by its grip, held, let go: it closes */
  | 'menu-pull'
  /** Phones: Browse open at its first height, its grip pulled up: it grows to its tall height
   * (n16jmtsq) */
  | 'menu-grow'
  /** Clicks (taps) the checkbox in the task's row: the check-off sequence, then it moves to
   * Completed */
  | 'check'
  /** C, with the task open in place: its card closes first, then it's checked off */
  | 'complete-key'
  /** Clicks (taps) the heading of the scenario's `foldSection`: its rows fold away, or back */
  | 'fold-section'
  /** Drags the task's row down by three rows with the mouse and lets go there */
  | 'drag-row'
  /** A board: drags the task's card into the next column with the mouse and lets go there */
  | 'drag-across'
  /** Drags the task's row onto Quick edit, holds it there until it opens, lets go on Complete
   * (or passes over the scenario's `quick` options and lets go on the last) */
  | 'quick-edit'
  /** Clicks (taps) the subtask count on the task's row: its subtasks fold away, or back */
  | 'fold-subtasks'
  /** Taps the link to its parent at the top of the open card: the parent opens (XYNG44if) */
  | 'open-parent'
  /** A task comes from another device (written to the stage's database, as a sync would): at the
   * list's top */
  | 'sync-add'
  /** The scenario's `other` task is trashed on another device */
  | 'sync-remove'
  /** F opens the page filter's field (it comes in the header); with it open, Escape closes it */
  | 'filter-field'
  /** Desktop: clicks the section outline's next name after the current one: the list scrolls there, the name in the list's colour moves with it */
  | 'outline-jump'
  /** The open task's date button: its time menu opens */
  | 'due-open'
  /** In the time menu: its Time chip, whose page takes the menu's place (a different height) */
  | 'due-panel'
  /** In a panel of the time menu: back to its first one */
  | 'due-back'
  /** In the time menu: its Deadline chip, whose page (its own calendar) takes the menu's place */
  | 'due-deadline'
  /** Phones, Habits: + opens the New routine sheet */
  | 'routine-new'
  /** In the routine sheet: its How often row, whose page takes the sheet's place (a different height) */
  | 'routine-page'
  /** In a page of the routine sheet: Back to its rows */
  | 'routine-back'
  /** In the routine sheet: Chore in Do · Avoid · Chore (Do when it's a chore): rows come or go */
  | 'routine-kind'
  /** On the routine sheet's How often page: Custom…, whose choices open below */
  | 'routine-custom'
  /** On the time menu's deadline page: Back to the first one */
  | 'due-start'
  /** Phones: the open task's Move button: the Move to sheet opens */
  | 'move-open'
  /** In Move to: the task's list (else the first with sections), which opens its sections (the
   * sheet: in the lists' place; the menu: beside it) */
  | 'move-into'
  /** In the Move to sheet: back to the lists */
  | 'move-back'
  /** In Move to (the sheet, or the menu with the task's list opened by `move-into`): the
   * scenario's `moveTo` section: the card closes and the task goes there */
  | 'move-section'
  /** As a search's pick: the list scrolls to the scenario's `other` task (its middle), which is lit */
  | 'reveal'
  /** …and back to its `task` */
  | 'reveal-back'
  /** 3 (high priority) on the task picked: in a list sorted by priority, it moves to its new place */
  | 'priority-key'
  /** Desktop: another list from the sidebar (`otherList`) */
  | 'other-list'
  /** Back, to the list before (or, after `follow-link`, to the task the link was in) */
  | 'list-back'
  /** A tap on the link to the scenario's `other` task in the open task's description: it opens
   * there (in its list) */
  | 'follow-link'
  /** The sidebar's item of `otherList`, or of `list` while `otherList` is shown: the lists
   * switch (soft fade) */
  | 'sidebar-list'
  /** Phones: the same in the open Browse card */
  | 'places-list'
  /** Phones: in the open Search card, the first of the recent lists */
  | 'go-recent'
  /** Phones: in the open Search card, its search bar: the card goes and the search sheet rises */
  | 'go-search'
  /** Phones: in the open Browse card, Settings in its head: the card goes, the sheet rises */
  | 'browse-settings'
  /** Phones: in the open Browse card, your name in its head: the card goes, the account sheet
   * rises */
  | 'browse-account'
  /** Habits: clicks the card of the habit named `task`: its details open beside the cards, or close */
  | 'habit-open'
  /** A list: clicks (taps) the row of the habit named `task` above its tasks: its details open in
   * place (the details card beside the list, a sheet on phones), or close */
  | 'list-habit-open'
  /** Habits: the card of `task` held by its name and dragged onto the card of `other` (in another
   * category), then dropped: the cards make room and it lands among them */
  | 'habit-drag'
  /** Habits: the card of `task` held by its name and dragged above the first category's heading,
   * then dropped: out of all categories (rOSNilLA) */
  | 'habit-drag-out'
  /** Phones, Habits: in the open View card, the next view */
  | 'go-view'
  /** Desktop: the button at the sidebar's foot that folds it away, or the one that brings it back */
  | 'sidebar-fold'
  /** Desktop: the task panel's left edge dragged 380 px to the left (wider: the list narrows,
   * then a list in the middle snaps to the left, gjwzs0xU) */
  | 'panel-widen'
  /** Desktop: the same edge dragged back 380 px (narrower: the list back in the middle) */
  | 'panel-narrow'
  /** Desktop: the sidebar head's other tool, Tasks from Habits or Habits from Tasks: the sidebar
   * stays, what's in it changes with the page (hr8Ym8Yn) */
  | 'sidebar-tool'
  /** Phones: drags + from the bar up to the task's row, past two more, and lets go there */
  | 'fab-drag'
  /** Phones: holds + still: its other kinds (Note, Habit) come up from the bottom (iDxDy60T) */
  | 'fab-hold'
  /** Phones: Note in what + held offers: its card in place */
  | 'fab-note'
  /** Phones: the header's ⋯: the list's sheet comes up */
  | 'header-more'
  /** Phones: Move to in the header's open ⋯: the sheet turns to its choices */
  | 'header-page'
  /** Phones: Undo comes (as for a task moved to another list): its card pops in above the bar, Follow at its end */
  | 'undo-in'
  /** Phones: Undo goes: its card pops out */
  | 'undo-out'
  /** Someone else's comment on the task: its card comes (ActivityCard) */
  | 'activity-in'
  /** Drags the card sideways a little and back part of the way, lets go: it goes back home */
  | 'activity-nudge'
  /** Swipes the card away sideways (to the right): it flies off and is gone */
  | 'activity-swipe'
  /** Swipes the card away upwards: it flies off and is gone */
  | 'activity-swipe-up'
  /**
   * The user changes the task on another device: the own-edit card comes (lib/own-edits.ts);
   * again while it shows, the `other` task folds in as a second line, in place
   */
  | 'own-edit'
  /** Phones: a board's next column snaps into view (as a swipe across the board leaves it) */
  | 'board-next'
  /** The view scrolled down 300 px, smoothly (a wheel's glide): the header turns into its pill
   * (the islands, BOuZt1bm) */
  | 'scroll-down'
  /** The "to the top" button: the view glides back to its top, the pill turns back */
  | 'to-top'
  /** Opens the task and clicks (taps) the `other` row while its card is still opening */
  | 'open-switch'
  /** Phones: a long press on the task's row (it's picked; a list it can't be dragged in): the bar
   * turns into the batch bar */
  | 'pick'
  /** Phones, tasks picked: a tap on the `other` row adds it to them (or takes it out) */
  | 'pick-other'
  /** Phones, tasks picked: the batch bar's X: none are, the bar turns back into the pill */
  | 'unpick'
  /** Phones, tasks picked: the batch bar's ⋯, then Mark as done: they're done, the pill is back */
  | 'batch-done'
  /** In the batch bar's open ⋯: Mark as done (the second half of `batch-done`) */
  | 'batch-done-item'
  /** The open task's ⋯ button, then Delete in its menu: the task goes to the trash */
  | 'delete'
  /** In the open ⋯ menu: Delete (the second half of `delete`) */
  | 'delete-tile'
  /**
   * Phones: the on-screen keyboard comes up: the window ends at its top (`KEYBOARD_TOP`), as
   * app.html's `interactive-widget=resizes-content` has it. On an Android device
   * (MOTION_ANDROID) the real keyboard does that by itself: nothing is done there.
   */
  | 'keyboard-up'
  /** Phones: the on-screen keyboard goes: the window is the screen's height again */
  | 'keyboard-down'
  /** Phones, a task open: drags its card down from its title, far past the threshold, slowly,
   * lets go: it moves with the finger, then goes off downwards (swipe-close.ts; needs real touch) */
  | 'swipe-close'
  /** Phones, a task open: drags its card up from its bottom past the threshold, lets go: it goes
   * off upwards */
  | 'swipe-close-up'
  /** Phones, a task open: drags its card down a little (short of the threshold), lets go: it
   * glides back, nothing else moved */
  | 'swipe-back'
  /** Phones, a task open: pulls its card down slowly, holds still, pulls on and back a little,
   * lets go short of the threshold: it glides back (ZYZdc8X3) */
  | 'swipe-hold'
  /** Calendar, desktop: P, Plan mode comes or goes (To schedule beside the days) */
  | 'plan-key'
  /** Calendar, desktop: the toolbar's Plan button */
  | 'plan-button'
  /** Calendar, desktop: To schedule's X */
  | 'plan-close'
  /** Calendar, phones: the month name, whose menu holds the Plan switch */
  | 'calendar-menu'
  /** Calendar, phones: in the open menu, the Plan switch (the menu folds away) */
  | 'plan-switch'
  /** Calendar, phones: the Planning bar's Done */
  | 'plan-done'
  /** Calendar, phones: the Planning bar's Open plan: To schedule comes as a sheet */
  | 'plan-sheet'
  /** Calendar, phones: in To schedule's sheet, its first task: the bar turns into the placing one */
  | 'plan-pick'
  /** Calendar, phones: the placing bar's Cancel: the Planning bar is back */
  | 'place-cancel';

export const ACTION_LABELS: Record<MotionAction, string> = {
  'checklist-check': 'Tick a checklist line',
  'checklist-fold': 'Fold Completed (checklist)',
  'checklist-drag': 'Drag a checklist line',
  open: 'Open',
  'close-escape': 'Escape',
  'close-save': 'Save',
  'close-outside': 'Click outside',
  'close-back': 'Back',
  switch: 'Other row',
  'close-reopen': 'Close, then open again',
  'tap-title': 'Tap its title',
  'open-close': 'Open, close at once',
  'close-switch': 'Close, then other row',
  new: 'New task',
  'new-inbox': 'I (new task for the Inbox)',
  'add-enter': 'Enter',
  'filter-tag': 'Tags filter',
  'filter-tag-pick': 'A tag in the Tags menu',
  'filter-tag-close': 'Close the Tags menu',
  'filter-done': 'Completed chip',
  'menu-go': 'Search card',
  'menu-places': 'Browse card',
  'menu-view': 'View sheet',
  'slot-hold': 'Slot held',
  'menu-again': 'Card button again',
  'menu-other': 'Other card',
  'menu-outside': 'Tap above the card',
  'menu-pull-back': 'Pull the card down a little',
  'menu-pull': 'Pull the card down to close',
  'menu-grow': 'Pull Browse up (tall)',
  check: 'Checkbox',
  'complete-key': 'C (complete)',
  'fold-section': 'Fold a section',
  'drag-row': 'Drag the row',
  'drag-across': 'Drag to the next column',
  'quick-edit': 'Drag onto Quick edit',
  'fold-subtasks': 'Fold its subtasks',
  'open-parent': 'Open its parent from the card',
  'sync-add': 'A task comes by sync',
  'sync-remove': 'A task goes by sync',
  'fab-drag': 'Drag + into the list',
  'fab-hold': 'Hold +',
  'fab-note': 'Note, from +',
  'header-more': 'The header’s more button',
  'header-page': 'Add, in ⋯',
  'sidebar-fold': 'Fold the sidebar',
  'panel-widen': 'Widen the task panel',
  'panel-narrow': 'Narrow the task panel',
  'sidebar-tool': 'Tasks or Habits in the sidebar',
  'habit-open': 'Open or close a habit',
  'list-habit-open': 'Open or close a list’s habit',
  'habit-drag': 'Drag a habit into another category',
  'habit-drag-out': 'Drag a habit out of all categories',
  'priority-key': '3 (high priority)',
  'other-list': 'Another list',
  'list-back': 'Back',
  'follow-link': 'Link in the description',
  'sidebar-list': 'A list in the sidebar',
  'places-list': 'A list in Browse',
  'go-recent': 'A recent list in Search',
  'go-search': 'The search bar in Search',
  'browse-settings': 'Settings in Browse',
  'browse-account': 'Your name in Browse',
  'go-view': 'Next view in View',
  reveal: 'Scroll to a task (search)',
  'reveal-back': 'Scroll back',
  'move-open': 'Its place (Move to)',
  'move-into': 'A list in Move to',
  'move-back': 'Back in Move to',
  'move-section': 'A section in Move to',
  'due-open': 'Date button',
  'due-panel': 'Time chip in the date menu',
  'due-back': 'Back in the date menu',
  'due-deadline': 'Deadline chip in the date menu',
  'routine-new': '+ on Habits: New routine',
  'routine-page': 'How often in the routine sheet',
  'routine-back': 'Back in the routine sheet',
  'routine-kind': 'Chore / Do in the routine sheet',
  'routine-custom': 'Custom… in How often',
  'due-start': 'Back from the deadline page',
  'outline-jump': 'Next name in the outline',
  'filter-field': 'Filter field (F, Escape)',
  'undo-in': 'Undo comes',
  'undo-out': 'Undo goes',
  'activity-in': 'Someone comments',
  'activity-nudge': 'Nudge the card',
  'activity-swipe': 'Swipe the card away',
  'activity-swipe-up': 'Swipe the card up',
  'own-edit': 'Edit on another device',
  'board-next': 'Next column',
  'scroll-down': 'Scroll down',
  'to-top': 'To the top',
  'open-switch': 'Open, other row at once',
  pick: 'Swipe to pick',
  'pick-other': 'Tap another row',
  unpick: 'X in the batch bar',
  'batch-done': 'Done in the batch bar’s ⋯',
  'batch-done-item': 'Mark as done',
  delete: 'Delete in ⋯',
  'delete-tile': 'Delete tile',
  'keyboard-up': 'Keyboard comes up',
  'keyboard-down': 'Keyboard goes',
  'swipe-close': 'Swipe down to close',
  'swipe-close-up': 'Swipe up to close',
  'swipe-back': 'Swipe a little, let go',
  'swipe-hold': 'Pull slowly, hold, let go',
  'plan-key': 'P (Plan mode)',
  'plan-button': 'Plan button',
  'plan-close': 'X on To schedule',
  'calendar-menu': 'Month name (menu)',
  'plan-switch': 'Plan switch',
  'plan-done': 'Done on the Planning bar',
  'plan-sheet': 'Open plan',
  'plan-pick': 'A task in To schedule',
  'place-cancel': 'Cancel placing',
};

export interface Scenario {
  id: string;
  title: string;
  /** What to look at */
  note: string;
  /** The list it shows (by name, from DEMO_LISTS or `lists`) */
  list: string;
  /** Lists of its own, after the demo lists */
  lists?: DemoList[];
  /** The showcase project is added too (its lists by name: `Dates & reminders`, …) */
  showcase?: boolean;
  /** Another view instead of the list (its name in VIEW_PATHS: `habits`, `calendar`; the stage opens its path) */
  view?: string;
  /** Habits in lists (by name), after the demo habits: shared with the list */
  habitsIn?: { list: string; name: string; mode?: 'together' | 'each' }[];
  /** Every demo habit in a category: the others in a "Morning" one before Evening */
  habitsCategorized?: boolean;
  /** How the list groups and sorts (its view settings), when not by hand */
  listView?: {
    group: 'none' | 'section' | 'priority' | 'due' | 'tag';
    sort: 'manual' | 'due' | 'priority' | 'title' | 'changed';
    dir: 'asc' | 'desc';
    /** Rows cut their title after this many lines (0: never; 2 when unset) */
    lines?: number;
    /** Rows show their description's start below the title */
    notes?: boolean;
  };
  /** Where the task's row is in the list's view before anything happens (scrolled there) */
  rowAt?: 'start' | 'center' | 'end';
  /** Dark instead of light */
  theme?: 'dark';
  /** The editor isn't loaded ahead: the first card that opens loads it (what it holds comes late) */
  coldEditor?: boolean;
  /** The list `other-list` goes to (by name) */
  otherList?: string;
  /** Done first, not recorded (`pnpm motion:check`; in the playground: its buttons) */
  setup?: MotionAction[];
  /** The task the motion is about (its title) */
  task: string;
  /** The row clicked by `switch` */
  other: string;
  /** What `new` writes in a new task's card: one title per `new` in the sequence, in turn */
  newTitles?: string[];
  viewport: 'desktop' | 'phone';
  /** Another window size than the viewport's (VIEWPORTS), e.g. a wide desktop */
  size?: { width: number; height: number };
  /** Device settings for this scenario (localStorage keys of prefs.svelte.ts) */
  prefs?: Record<string, string>;
  /** How this device shows the scenario's list (its `ensydo:list-looks` entry), e.g. Completed shown */
  listLook?: ListLook;
  /** The tag whose chip `filter-tag` taps */
  filterTag?: string;
  /** The section `move-section` picks (its name) */
  moveTo?: string;
  /** The section `fold-section` folds (its name) */
  foldSection?: string;
  /** Scrolled to the list's end before anything happens */
  scrollToEnd?: boolean;
  /** Scrolled down by this many px (from the list's top) before anything happens */
  scrollBy?: number;
  /** `quick-edit`: the options it passes over once Quick edit is open (selectors in it), let go
   * on the last; without it, let go on Complete */
  quick?: string[];
  /** What `pnpm motion:check` does, in order, each recorded on its own */
  sequence: MotionAction[];
}

export const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
} as const;

/** Where a phone's window ends while its on-screen keyboard is up (`keyboard-up`), in px */
export const KEYBOARD_TOP = 500;

/** Every way to close it on a desktop, with an open before each */
const CLOSINGS: MotionAction[] = [
  'open',
  'close-escape',
  'open',
  'close-outside',
  'open',
  'switch',
];

/** The actions that exist on a viewport */
export const actionsFor = (viewport: Scenario['viewport']): MotionAction[] =>
  viewport === 'phone'
    ? [
        'open',
        'close-back',
        'follow-link',
        'list-back',
        'close-outside',
        'switch',
        'open-switch',
        'close-reopen',
        'new',
        'add-enter',
        'filter-tag',
        'filter-done',
        'menu-go',
        'menu-places',
        'menu-view',
        'slot-hold',
        'menu-again',
        'menu-other',
        'menu-outside',
        'menu-pull-back',
        'menu-pull',
        'menu-grow',
        'drag-row',
        'quick-edit',
        'fab-drag',
        'fab-hold',
        'fab-note',
        'header-more',
        'header-page',
        'undo-in',
        'undo-out',
        'activity-in',
        'activity-nudge',
        'activity-swipe',
        'activity-swipe-up',
        'own-edit',
        'filter-field',
        'due-open',
        'due-panel',
        'due-back',
        'due-deadline',
        'routine-new',
        'routine-page',
        'routine-back',
        'routine-kind',
        'routine-custom',
        'due-start',
        'move-open',
        'move-into',
        'move-back',
        'move-section',
        'reveal',
        'reveal-back',
        'list-habit-open',
        'checklist-check',
        'checklist-fold',
        'checklist-drag',
        'calendar-menu',
        'plan-switch',
        'plan-done',
        'plan-sheet',
        'plan-pick',
        'place-cancel',
      ]
    : [
        'open',
        'close-escape',
        'close-outside',
        'switch',
        'open-switch',
        'delete',
        'close-reopen',
        'new',
        'add-enter',
        'filter-tag',
        'filter-done',
        'check',
        'complete-key',
        'fold-section',
        'fold-subtasks',
        'drag-row',
        'quick-edit',
        'drag-across',
        'sidebar-fold',
        'panel-widen',
        'panel-narrow',
        'sidebar-tool',
        'habit-open',
        'list-habit-open',
        'filter-field',
        'outline-jump',
        'due-open',
        'due-panel',
        'due-back',
        'due-deadline',
        'due-start',
        'move-open',
        'move-into',
        'move-section',
        'reveal',
        'reveal-back',
        'priority-key',
        'other-list',
        'list-back',
        'follow-link',
        'activity-in',
        'activity-nudge',
        'activity-swipe',
        'activity-swipe-up',
        'own-edit',
        'checklist-check',
        'checklist-fold',
        'checklist-drag',
        'plan-key',
        'plan-button',
        'plan-close',
      ];

/**
 * Titles of every length, for the title's path as a card opens and closes (the path-* scenarios,
 * CpuTJZ63). On a phone a row cuts after 2 lines.
 */
const TITLES = {
  one: 'Call Ana back',
  two: 'Pick up the bike from the repair shop before it closes',
  cut: 'Ask the landlord about the heating, the window in the bedroom that doesn’t close and when the painters can come, and whether the deposit covers the stain on the floor',
  huge: Array.from(
    { length: 22 },
    (_, i) =>
      `Step ${i + 1}: write down what was said in the meeting about the move, the boxes, the van and who takes the plants`,
  ).join(', '),
};

/** Phones: every way to close it, with an open before each, and a close that's opened again */
const PHONE_CLOSINGS: MotionAction[] = [
  'open',
  'close-back',
  'open',
  'close-outside',
  'open',
  'close-reopen',
  'close-back',
  'open-close',
  'open',
  'close-switch',
  'close-back',
];

/** Desktop: every way to close it, with an open before each, and a close that's opened again */
const DESKTOP_CLOSINGS: MotionAction[] = [
  ...CLOSINGS,
  'close-escape',
  'open',
  'close-reopen',
  'close-escape',
  'open-close',
  'open',
  'close-switch',
  'close-escape',
];

/**
 * The title's path as a card opens and closes in place (CpuTJZ63): it
 * has to move smoothly whatever the title's length, the row's place, what the card holds, the
 * way it's closed, the screen and the theme. The probe's `titlePath` judges every frame.
 */
const PATH_SCENARIOS: Scenario[] = [
  ...(
    [
      ['one', 'A one-line title', TITLES.one],
      ['two', 'A title of two lines on a phone', TITLES.two],
      ['cut', 'A title the row cuts (4 lines in the card), with a description', TITLES.cut],
      ['note', 'A note with a cut title and a description', 'Note: Ask the landlord'],
    ] as const
  ).flatMap(([id, title, task]): Scenario[] => [
    {
      id: `path-phone-${id}`,
      title: `Title path, phone: ${title.toLowerCase()}`,
      note: 'The first line of the title goes from the row’s to the card’s and back without a step.',
      list: 'Titles',
      task,
      other: 'Water the ferns',
      viewport: 'phone',
      rowAt: 'center',
      sequence: PHONE_CLOSINGS,
    },
    {
      id: `path-desktop-${id}`,
      title: `Title path, desktop: ${title.toLowerCase()}`,
      note: 'The first line of the title goes from the row’s to the card’s and back without a step.',
      list: 'Titles',
      task,
      other: 'Water the ferns',
      viewport: 'desktop',
      rowAt: 'center',
      listView: { group: 'none', sort: 'manual', dir: 'asc', lines: 1 },
      sequence: DESKTOP_CLOSINGS,
    },
  ]),
  ...(
    [
      [
        'middle',
        'a long title, long description (the 2026-10-23 video)',
        'Damp patch by the window',
        'center',
        'Repaint the garden gate',
      ],
      // (The other row above it: those below lie under the phone’s bar, where the tap that switches went
      // to the Inbox, bVpLkmST.)
      [
        'low',
        'a row just above the round buttons',
        'Storage: how to reduce',
        'end',
        'Boiler service',
      ],
    ] as const
  ).map(([id, title, task, rowAt, other]): Scenario => ({
    id: `path-long-${id}`,
    title: `Title path, phone, a long list: ${title}`,
    note: 'Sections, long titles and descriptions, as in a long list of everyday tasks.',
    list: 'Renovation',
    task,
    other,
    viewport: 'phone',
    rowAt,
    sequence: PHONE_CLOSINGS,
  })),
  {
    id: 'path-loose-close',
    title: 'Title path, phone: a long task outside the sections, closed by a tap beside it',
    note: 'A long list (aLvmUDUP): a long task with its description shown, at the top of the list above its sections. Its close starts from the open card in the first frame, the second close too.',
    list: 'Loose',
    lists: [
      {
        name: 'Loose',
        tasks: [
          {
            title:
              'Kitchen fitting stuck: the cabinets came but two doors are the wrong size and the worktop is cut for the old sink (order 10325, delivery 26082, invoice 26089), so the fitter can’t finish on Thursday and won’t come back alone: - call the shop before noon > ask for the right doors and a new worktop: if they can’t deliver this week, move the fitter to Tuesday. URGENT: the plumber waits for it (week 49).',
            body: 'Called the shop on 2026-12-06 at 08:18: they check the order and call back by noon tomorrow; a visit follows',
            priority: 3,
            comments: 2,
          },
        ],
        sections: [
          {
            name: 'Backlog Longterm',
            tasks: [
              { title: 'Paint the hallway once the new light fittings are in (after the move)' },
              { title: 'Sort the garage shelves and take the old paint to the recycling yard' },
            ],
          },
          {
            name: 'Todo',
            tasks: [
              { title: 'Find a carpenter for the wardrobe in the small bedroom (get a quote)' },
              { title: 'Repaint the garden gate' },
              { title: 'Write the release notes' },
              { title: 'Record a demo' },
              { title: 'Plan the launch' },
              { title: 'Ship it' },
              { title: 'Pick up the parcel' },
            ],
          },
        ],
      },
    ],
    listView: { group: 'section', sort: 'manual', dir: 'asc', notes: true },
    task: 'Kitchen fitting stuck',
    other: 'Repaint the garden gate',
    viewport: 'phone',
    rowAt: 'start',
    sequence: ['open', 'close-outside', 'open', 'close-outside'],
  },
  {
    id: 'path-long-dark',
    title: 'Title path, phone, a long list, dark',
    note: 'The card’s background against the page’s in dark mode.',
    list: 'Renovation',
    task: 'Damp patch by the window',
    other: 'Repaint the garden gate',
    viewport: 'phone',
    rowAt: 'center',
    theme: 'dark',
    // (Not `switch`: the card covers the other row, so that tap landed on the card, switching
    // nothing, and on a phone sometimes on a button near it, which opened a sheet, O0DXHnWK.)
    sequence: ['open', 'close-back', 'open', 'close-switch'],
  },
  {
    id: 'path-long-low-cold',
    title: 'Phone: a long task low on the screen, the editor not loaded yet',
    note: 'What the card holds comes while it unfolds: it still opens in one motion, up into view, not opened and then slid up (the 22:27 video, 2026-10-28).',
    list: 'Renovation',
    task: 'Window seals: the living',
    other: 'Repaint the garden gate',
    viewport: 'phone',
    rowAt: 'end',
    coldEditor: true,
    sequence: ['open', 'close-back', 'open'],
  },
  {
    id: 'path-long-desktop',
    title: 'Title path, desktop, a long list',
    note: 'Sections, long titles and descriptions, on a wide screen.',
    list: 'Renovation',
    task: 'Damp patch by the window',
    other: 'Storage: how to reduce',
    viewport: 'desktop',
    rowAt: 'center',
    sequence: DESKTOP_CLOSINGS,
  },
  {
    id: 'path-long-desktop-low',
    title: 'Title path, desktop, a long list: a row low on the screen',
    note: 'Its card rises to fit, its title going far over the rows above: on the card’s surface, never over their text (azenI0jP, the user’s recording 2026-11-05).',
    list: 'Renovation',
    task: 'Plan (with a sketch): the living room',
    other: 'Repaint the garden gate',
    viewport: 'desktop',
    rowAt: 'end',
    sequence: DESKTOP_CLOSINGS,
  },
  {
    id: 'agents-new-desktop',
    title: 'Desktop, a long list: a new task (T) above the sections',
    note: 'Its card floats over the list where the task goes: no row moves while it’s written; added, its title goes into its new row and the rows below make its room once (L2LOsbUH).',
    list: 'Renovation',
    task: 'Repaint the garden gate',
    other: 'Repaint the garden gate',
    viewport: 'desktop',
    newTitles: ['Write the release notes', 'Ship it'],
    sequence: ['new', 'add-enter', 'new', 'close-escape'],
  },
  {
    id: 'board-new',
    title: 'Desktop, board: a new task at a column’s end',
    note: 'Its card floats over the column where the task goes and closes into its new card as one piece; given up, it fades and nothing moves (L2LOsbUH).',
    list: 'Board',
    task: 'Write the release notes',
    other: 'Record a demo',
    viewport: 'desktop',
    newTitles: ['Plan the launch', 'Ship it'],
    sequence: ['new', 'add-enter', 'new', 'close-escape'],
  },
  ...(['desktop', 'phone'] as const).map((viewport): Scenario => ({
    id: `${viewport}-upcoming-new`,
    title: `${viewport === 'phone' ? 'Phone' : 'Desktop'}: Upcoming, a new task`,
    note: 'In a view of tasks from several lists: its card floats over the view where the task goes, no row moving until it’s added (L2LOsbUH).',
    list: 'Groceries',
    view: 'upcoming',
    lists: [
      {
        name: 'Week',
        tasks: [
          { title: 'Send the invoice', due: 'tomorrow', priority: 3, comments: 1 },
          { title: 'Ginger', due: 'tomorrow', body: 'For the tea.' },
        ],
      },
    ],
    task: 'Send the invoice',
    other: 'Ginger',
    viewport,
    ...(viewport === 'phone' ? { prefs: { 'ensydo:phone-details': '"inline"' } } : {}),
    newTitles: ['Pick up the parcel', 'Ship it'],
    sequence: ['new', 'add-enter', 'new', viewport === 'phone' ? 'close-back' : 'close-escape'],
  })),
  {
    id: 'path-long-new',
    title: 'Title path, phone: a new task with a long title on a full screen',
    note: 'Written, then added: its card closes into its row as the keyboard goes.',
    list: 'Renovation',
    task: 'Repaint the garden gate',
    other: 'Repaint the garden gate',
    viewport: 'phone',
    rowAt: 'center',
    newTitles: [`Write down ${TITLES.cut.slice(4)}`],
    sequence: ['new', 'add-enter'],
  },
];

/** A tall task with comments in the middle of a list (its card has the reply field), VmUyOShd */
const ERRANDS: DemoList = {
  name: 'Errands',
  tasks: [
    ...['Post office', 'Pharmacy', 'Bike shop', 'Library books', 'Dry cleaning', 'Key copy'].map(
      (title) => ({ title }),
    ),
    {
      title: 'Plan the move: boxes, the van, who helps on Saturday',
      body: 'Boxes from the hardware store, twenty or so.\n\n- Van booked for 8 to 6\n- Ask Ben and Mia to help\n- Pizza for everyone after\n- Tape, markers, bubble wrap\n- The sofa goes first\n\nThe keys go back on Monday; the meter readings before that. Photos of every room for the deposit, and the new address to the bank, the post office and work.\n\nSunday: unpack the kitchen first, then the beds.',
      comments: 2,
      tags: ['moving'],
    },
    ...['Bank', 'Shoes repaired', 'Plants watered', 'Recycling', 'Car wash', 'Hardware store'].map(
      (title) => ({ title }),
    ),
  ],
};

/**
 * A long list: a task whose description links to one far below it,
 * out of sight (MheUqVbd: following a task's link to another switched the card with long frames)
 */
const LINKED: DemoList = {
  name: 'Linked',
  sections: [
    {
      name: 'Doing',
      tasks: [
        {
          title: 'Lots of noise when opening the garage door (second half of the morning)',
          body: 'Grouped with {{Oil the hinges and the rollers of the garage door, both sides}} (garage). Heard from the hallway: the noise is the top roller on the left side.',
          comments: 2,
        },
        ...Array.from({ length: 6 }, (_, i) => ({
          title: `Garage ${i + 1}: shelves, hooks and the bike rack`,
        })),
      ],
    },
    {
      name: 'Review',
      tasks: [
        ...Array.from({ length: 24 }, (_, i) => ({
          title: `Garden ${i + 1}: the hedge along the street gets a trim in spring`,
          comments: i % 3,
        })),
        {
          title: 'Oil the hinges and the rollers of the garage door, both sides',
          body: 'Needs to run quietly, no squeaks at all, both ways',
          comments: 4,
        },
      ],
    },
  ],
};

/** A parent with a description and many subtasks (its row scrolls away above the last), XYNG44if */
const LAUNCH: DemoList = {
  name: 'Launch',
  tasks: [
    ...[
      'Pick a date',
      'Book the room',
      'Ask for quotes',
      'Print the flyers',
      'Hire a photographer',
    ].map((title) => ({ title })),
    {
      title: 'Before the site goes live',
      body: 'What has to be true before the site goes live: the copy read twice, every page checked on a phone, the forms tested end to end.\n\nThe domain moves on Friday.',
      subtasks: [
        'Write the hero copy',
        'Pricing table',
        'FAQ',
        'Legal pages',
        'Contact form',
        'Newsletter sign-up',
        'Favicon and icons',
        'Social cards',
        'Analytics off by default',
        'Cookie-free fonts',
        'Sitemap',
        'Check the links',
      ],
    },
    ...[
      'Order the stickers',
      'Thank the testers',
      'Plan the launch party',
      'Write the announcement',
      'Tell the newsletter',
      'Post on the forum',
      'Update the README',
    ].map((title) => ({ title })),
  ],
};

/** A list for the checklist scenarios only */
const PICNIC: DemoList = {
  name: 'Picnic',
  tasks: [
    {
      title: 'Pack the picnic basket',
      checklist: [
        { text: 'Sandwiches' },
        { text: 'Lemonade' },
        { text: 'Strawberries' },
        { text: 'Napkins' },
        { text: 'Plates', done: true },
        { text: 'Bottle opener', done: true },
      ],
    },
    { title: 'Blanket' },
    { title: 'Sunscreen' },
  ],
};

/** /dev/row-wrap: rows of a long list (eWoQgqwy), whose details went below every title */
const NOTE = 'What to do, in a few lines.';
export const ROW_LISTS: DemoList[] = [
  {
    name: 'Rows',
    sections: [
      {
        name: 'Todo',
        tasks: [
          {
            title:
              'Energy bill: find out why the monthly gas bill went up ~10 % and cut it (heating, hot water, an old gas boiler)',
            body: NOTE,
          },
          {
            title: 'Car inspection: a failed brake light check leaves the car off the road (MOT)',
            body: NOTE,
            comments: 1,
            priority: 2,
          },
          { title: 'Holiday: follow-ups after the trip', body: NOTE, priority: 3 },
          {
            title:
              'Garden: the other planned beds (herbs, berries, beans, the pond) after the main border',
            body: NOTE,
          },
          {
            title:
              'Bike: the gears skip across the middle cogs, the chain sometimes jumps once (uphill) After the service in May: on the long climb home it slips in about 1 of 2 rides, so the shop says a new cassette, maybe the chain and rings too',
            note: true,
            comments: 1,
          },
          {
            title: 'Shared flat: drop the old cleaning rota once nobody writes on the board',
            body: NOTE,
          },
          {
            title:
              'make a mood board that explores the look of the living room and the hall, i.e. wall colours, curtain and rug styles, lamp shades, sofa placement (where it sits relative to the window and the door), and the lighting',
            tags: ['design'],
          },
        ],
      },
      {
        name: 'Ideas',
        tasks: [
          { title: 'Per-room storage boxes (labels)', body: NOTE },
          {
            title: 'Swimming lessons for the kids (pool first, the lake in summer later)',
            body: NOTE,
            priority: 2,
          },
          { title: 'More plants on the balcony', body: NOTE },
          {
            title: 'Garden extras: raised beds, a rain barrel, a compost bin, a small greenhouse',
            body: NOTE,
          },
          { title: 'Learn the guitar', body: NOTE },
          {
            title:
              'research: how much would solar panels on the roof cost? the town or the energy company might have a grant that only works if we apply before the end of the year',
            body: NOTE,
            comments: 1,
          },
          { title: 'Spare keys for the neighbours next door', body: NOTE },
          {
            title: 'Kitchen: a new tap for the sink (the plumber) in the spring',
            body: NOTE,
            priority: 3,
          },
          {
            title: 'Holidays 2027: Spain, Italy (Sicily) and Portugal, with flights and a car',
            body: NOTE,
            priority: 3,
            due: 'tomorrow',
          },
          { title: 'Family calendar on the fridge', body: NOTE, priority: 3, tags: ['calendar'] },
        ],
      },
    ],
  },
];

/** A moving task, in short: a task link amid the text, code, a list */
const RICH_TASKS: DemoTask[] = [
  { title: 'Move 4: pack the kitchen', done: true },
  { title: 'Move: read the gas and power meters in the old flat (photo of each)' },
  {
    title: 'Move: internet at the new flat (once the provider is decided)',
    comments: 2,
    body: [
      'From Move 4 ({{Move 4: pack the kitchen}}). Waits for Sam’s decision which provider to take (2026-11-02: decide later); don’t ask again, pick this up once it’s decided.',
      '',
      'The new flat has no internet line yet (`fibre box in the hallway`, `line ID` not on the contract). To set it up:',
      '',
      '- **Keep one router** across both flats (take the old one along `in the box it came in`, or rent one, then `reset it to factory settings and keep the old Wi-Fi name`), set up on the same evening.',
      '- **Book the technician** (online `first free slot`, or by phone `mornings only`); the confirmation goes into the `move folder` and the `calendar`.',
    ].join('\n'),
  },
  {
    title: 'Post: forward the letters once the old address closes (online or in a shop)',
    comments: 1,
  },
  { title: 'Move 6: the cellar' },
];

/**
 * The same with a date, tags and a subtask on each, so the rows' details go on a line of their own
 * (more than details-place's `maxBeside`; tags are one icon and a
 * date and tags alone fit beside): the
 * strip a card closes into is two lines high, and its description's first line would show in it
 * (qK4fVKDW)
 */
const RICH_BELOW: DemoTask[] = RICH_TASKS.map((t) => ({
  ...t,
  due: '2026-10-31',
  tags: ['home', 'moving'],
  subtasks: ['Write it down'],
}));

/**
 * The list look lab (/dev/list-look): one busy, shared list where nearly every row carries
 * something: start dates (missed, today, later), deadlines, repeats, reminders, priorities, one to
 * four tags, people, subtasks, checklists, notes, comments, files, long titles and short ones.
 */
const BUSY_NOTE = 'The details are in the description: what to check, who to ask.';
export const BUSY_LISTS: DemoList[] = [
  {
    name: 'Busy week',
    members: ['Ana', 'Ben', 'Mira'],
    tasks: [
      {
        title: 'Send the signed contract back to the landlord',
        in: -2,
        priority: 3,
        tags: ['legal', 'home'],
        files: 1,
        reminder: true,
      },
      { title: 'Pay the electricity bill', in: 0, repeat: 'monthly', tags: ['finance'] },
      {
        title: 'Book the car service',
        in: 0,
        deadline: 2,
        tags: ['car', 'errand'],
        comments: 1,
      },
    ],
    sections: [
      {
        name: 'Launch',
        tasks: [
          {
            title: 'Final review of the launch announcement',
            in: 0,
            priority: 3,
            tags: ['launch', 'copy', 'marketing'],
            assignee: 'Ana',
            comments: 3,
            body: BUSY_NOTE,
            deadline: 1,
          },
          {
            title: 'Landing page: hero copy, pricing table and the FAQ',
            in: 1,
            priority: 2,
            tags: ['web', 'design', 'launch', 'copy'],
            assignee: 'Mira',
            subtasks: ['Hero copy', 'Pricing table', 'FAQ'],
            files: 2,
          },
          {
            title: 'Fix the sign-up email that lands in spam',
            in: -1,
            priority: 3,
            tags: ['bug'],
            assignee: 'Ben',
            comments: 2,
            reminder: true,
          },
          {
            title: 'Press kit',
            deadline: 5,
            tags: ['marketing'],
            checklist: [
              { text: 'Logo pack', done: true },
              { text: 'Screenshots', done: true },
              { text: 'Founder photo' },
              { text: 'Fact sheet' },
            ],
          },
          {
            title: 'Record the two-minute demo video for the website and the app stores',
            in: 3,
            time: '10:00',
            tags: ['video', 'launch'],
            assignee: 'Ana',
            body: BUSY_NOTE,
          },
          { title: 'Status page', tags: ['web'], priority: 1 },
          {
            title: 'Write the release notes',
            in: 2,
            tags: ['docs'],
            assignee: 'Ben',
            comments: 1,
            body: BUSY_NOTE,
          },
          {
            title: 'Weekly metrics check-in',
            in: 1,
            time: '09:30',
            repeat: 'weekly',
            reminder: true,
            tags: ['planning'],
          },
          {
            title: 'Decide on the beta invite wave sizes',
            note: true,
            body: 'Wave 1: 200 people from the waitlist. Wave 2 a week later, if the error rate stays low.',
          },
        ],
      },
      {
        name: 'Home',
        tasks: [
          {
            title: 'Groceries for the weekend',
            in: 0,
            tags: ['errand'],
            checklist: [
              { text: 'Bread', done: true },
              { text: 'Eggs' },
              { text: 'Tomatoes' },
              { text: 'Coffee beans' },
              { text: 'Oat milk' },
            ],
          },
          {
            title: 'Call the plumber about the kitchen tap',
            in: -3,
            priority: 2,
            tags: ['home'],
            comments: 1,
          },
          {
            title: 'Parent-teacher evening',
            in: 4,
            time: '18:00',
            reminder: true,
            tags: ['kids', 'family'],
            assignee: 'Mira',
          },
          { title: 'Water the plants', in: 0, repeat: 'daily', tags: ['home'] },
          {
            title: 'Tax return: collect the receipts and the statements from both banks',
            deadline: 9,
            priority: 2,
            tags: ['finance', 'legal'],
            files: 4,
            subtasks: ['Receipts', 'Bank A statements', 'Bank B statements', 'Donations'],
            body: BUSY_NOTE,
          },
          { title: 'Fix the bike light', tags: ['errand'] },
          {
            title: 'Renew the passport',
            deadline: -1,
            priority: 3,
            tags: ['legal', 'travel'],
            files: 1,
            reminder: true,
          },
          { title: 'Birthday present for Jonas', in: 6, tags: ['family'], priority: 1 },
          { title: 'Return the library books', in: 2 },
        ],
      },
      {
        name: 'Waiting',
        tasks: [
          {
            title: 'Quote from the electrician',
            in: 5,
            tags: ['home'],
            assignee: 'Ben',
            comments: 2,
          },
          {
            title: 'Refund for the broken headphones',
            in: -5,
            tags: ['finance', 'errand'],
            files: 1,
            body: BUSY_NOTE,
          },
          {
            title: 'Feedback from the accessibility audit on the checkout flow',
            deadline: 12,
            tags: ['research', 'web', 'ux'],
            assignee: 'Mira',
            comments: 4,
          },
          { title: 'Answer from the bank about the mortgage rate', in: 7, tags: ['finance'] },
        ],
      },
      {
        name: 'Someday',
        tasks: [
          { title: 'Learn to make proper sourdough' },
          { title: 'Try climbing at the new gym', tags: ['health'] },
          {
            title: 'Read: The Design of Everyday Things',
            tags: ['novel'],
            checklist: [{ text: 'Part 1', done: true }, { text: 'Part 2' }, { text: 'Part 3' }],
          },
          { title: 'Plan a long weekend in Porto', tags: ['travel'], body: BUSY_NOTE },
          { title: 'Sort the photos from last summer' },
        ],
      },
    ],
  },
];

/**
 * The islands lab (/dev/islands): colourful lists long enough to scroll under its floating surfaces in
 * every view, timed tasks across the week for the calendar's blocks, and done ones for Completed.
 */
const gt = (title: string, more: Partial<DemoTask> = {}): DemoTask => ({ title, ...more });
const ISLAND_LISTS: DemoList[] = [
  {
    name: 'Lisbon in December',
    sections: [
      {
        name: 'Before we go',
        tasks: [
          gt('Renew passport', {
            in: 0,
            time: '10:00',
            duration: 45,
            priority: 3,
            tags: ['travel'],
          }),
          gt('Book the train to Sintra', { in: 2, tags: ['booking', 'travel'] }),
          gt('Ask Lena to feed the cat', { in: 1, tags: ['family'] }),
          gt('Travel insurance', { in: 3, priority: 2, tags: ['money'] }),
          gt('Exchange some euros', { in: 5, tags: ['money'] }),
          gt('Print the boarding passes', { in: 9, tags: ['travel'] }),
        ],
      },
      {
        name: 'Packing',
        tasks: [
          gt('Pack the bag', {
            in: 10,
            checklist: [
              { text: 'Passport', done: true },
              { text: 'Chargers and adapter', done: true },
              { text: 'Rain jacket' },
              { text: 'Walking shoes' },
            ],
          }),
          gt('Download offline maps', { tags: ['travel'] }),
          gt('Camera and spare battery'),
          gt('Book for the flight', { tags: ['novel'] }),
        ],
      },
      {
        name: 'There',
        tasks: [
          gt('Pastéis de Belém, early morning', { tags: ['food'] }),
          gt('Tram 28 to Graça', { tags: ['travel'] }),
          gt('LX Factory on Sunday', { tags: ['food', 'design'] }),
          gt('Sunset at the Miradouro', { priority: 1 }),
          gt('Fado night in Alfama', { tags: ['booking'] }),
          gt('Day trip to Cascais', { tags: ['travel'] }),
        ],
      },
    ],
  },
  {
    name: 'Website relaunch',
    layout: 'board',
    sections: [
      {
        name: 'Ideas',
        tasks: [
          gt('Pricing page with three plans', { tags: ['design'] }),
          gt('Short demo video', { tags: ['marketing', 'video'] }),
          gt('Customer quotes', { tags: ['copy'] }),
          gt('Cookie-free analytics', { tags: ['backend'] }),
          gt('Changelog page', { tags: ['docs'] }),
          gt('Status page', { tags: ['web'] }),
        ],
      },
      {
        name: 'In progress',
        tasks: [
          gt('New hero illustration', { tags: ['design'], priority: 2, in: 3 }),
          gt('Rewrite the FAQ', { tags: ['copy'], in: 0, time: '14:00', duration: 90 }),
          gt('Mobile menu', { tags: ['design', 'web'] }),
          gt('Newsletter sign-up form', { tags: ['web', 'marketing'], priority: 1 }),
          gt('Image compression', { tags: ['backend'] }),
        ],
      },
      {
        name: 'Review',
        tasks: [
          gt('Dark mode screenshots', { tags: ['design'], in: 1, time: '11:00', duration: 60 }),
          gt('Blog post: why we rebuilt it', { tags: ['copy'], in: 4 }),
          gt('Accessibility pass', { tags: ['ux'], priority: 3 }),
          gt('Legal pages', { tags: ['docs'] }),
        ],
      },
      {
        name: 'Done',
        tasks: [
          gt('Pick the fonts', { tags: ['design'], done: true }),
          gt('Sitemap', { tags: ['web'], done: true }),
        ],
      },
    ],
  },
  {
    name: 'Home',
    sections: [
      {
        name: 'This week',
        tasks: [
          gt('Water the plants', { in: 0, tags: ['family'] }),
          gt('Call Grandma', { in: 0, time: '18:00', duration: 30, tags: ['family'] }),
          gt('Fix the bike light', { in: 1, priority: 2 }),
          gt('Pay the electricity bill', { in: 3, priority: 3, tags: ['money'] }),
          gt('Dentist', { in: 1, time: '08:30', duration: 45, tags: ['health'] }),
          gt('Yoga', { in: 0, time: '18:30', duration: 60, tags: ['health'] }),
          gt('Team planning', { in: 2, time: '10:00', duration: 60 }),
          gt('1:1 with Sam', { in: 3, time: '15:00', duration: 30 }),
          gt('Haircut', { in: 4, time: '17:00', duration: 45, tags: ['health'] }),
          gt('Write the quarterly report', { in: 0, time: '15:30', duration: 120, priority: 2 }),
          gt('Run by the river', { in: 2, time: '07:00', duration: 45, tags: ['health'] }),
          gt('Dinner with Mia and Jo', {
            in: 5,
            time: '19:30',
            duration: 120,
            tags: ['food', 'family'],
          }),
          gt('Farmers market', { in: 4, time: '09:00', duration: 90, tags: ['food'] }),
          gt('Piano lesson', { in: -1, time: '16:00', duration: 45 }),
          gt('Swim', { in: 1, time: '12:00', duration: 45, tags: ['health'] }),
        ],
      },
      {
        name: 'Someday',
        tasks: [
          gt('Paint the hallway'),
          gt('Sort old photos', { tags: ['family'] }),
          gt('New shelf for the kitchen'),
          gt('Learn to make bread', { tags: ['food'] }),
        ],
      },
      {
        name: 'Done lately',
        tasks: [
          gt('Clean the windows', { done: true }),
          gt('Return the parcel', { done: true }),
          gt('Book the car service', { done: true, tags: ['booking'] }),
        ],
      },
    ],
  },
  {
    name: 'Reading',
    tasks: [
      gt('The Overstory', { tags: ['novel'] }),
      gt('Klara and the Sun', { tags: ['novel'], in: 6 }),
      gt('A Psalm for the Wild-Built', { tags: ['novel'] }),
      gt('The Dawn of Everything', { tags: ['essay'] }),
      gt('Braiding Sweetgrass', { tags: ['essay'] }),
      gt('Piranesi', { tags: ['novel'], priority: 1 }),
      gt('The Ministry for the Future', { tags: ['novel'] }),
      gt('Tomorrow, and Tomorrow, and Tomorrow', { tags: ['novel'] }),
      gt('Four Thousand Weeks', { tags: ['essay'], in: 2 }),
      gt('The Left Hand of Darkness', { tags: ['novel'] }),
      gt('Sapiens', { tags: ['essay'], done: true }),
      gt('Project Hail Mary', { tags: ['novel'], done: true }),
    ],
  },
];

/**
 * Every scenario motion:check could play: the stage sets each up, the playground lists it, specs
 * and labs open the stage on it. Which of them motion:check plays is `SMOKE`.
 */
const STAGED: Scenario[] = [
  ...PATH_SCENARIOS,
  // The islands (BOuZt1bm): scrolled past 10 px the header turns into its pill (the title moving
  // up and getting smaller, the surface fading and growing in round it), the "to the top" button
  // comes; it glides the view back and all of it turns back.
  ...(['desktop', 'phone'] as const).map((viewport): Scenario => ({
    id: viewport === 'phone' ? 'phone-header-pill' : 'header-pill',
    title: `Header pill (${viewport})`,
    note: 'Scrolled, the header turns into a pill (all or nothing, 250 ms); the "to the top" button glides the view back and the pill turns back into the header (BOuZt1bm).',
    list: 'Lisbon in December',
    lists: ISLAND_LISTS,
    task: 'Book the train to Sintra',
    other: 'Renew passport',
    viewport,
    sequence: ['scroll-down', 'to-top'],
  })),
  // Phones: scrolled into a section, the pill grows a row naming it (C3b, 3KkysFsI), uncovered
  // from the pill's lower edge down; back at the top it's covered back up as the pill goes.
  {
    id: 'phone-section-pill',
    title: 'Section in the header pill (phone)',
    note: 'Scrolled past a section’s heading, the pill grows a row under the title naming the section (its ▾ opens a menu of them): the row is uncovered from the pill’s lower edge down, no height animates; back at the top it’s covered back up as the pill fades (3KkysFsI).',
    list: 'Launch plan',
    task: 'Build the sync API',
    other: 'Pick a name',
    viewport: 'phone',
    sequence: ['scroll-down', 'to-top'],
  },
  // History's tabs: scrolled, the header's pill takes them in (phones under its row, desktops in
  // it), back at the top it fades out round them as they go back under the header.
  ...(['desktop', 'phone'] as const).map((viewport): Scenario => ({
    id: viewport === 'phone' ? 'phone-tabs-pill' : 'tabs-pill',
    title: `History's tabs into the header pill (${viewport})`,
    note: 'Scrolled, the tabs glide into the header’s pill, which grows round them (phones: under the title; desktops: right of it); back at the top they glide back under the header while the pill fades out round them, its shape kept.',
    list: 'Lisbon in December',
    lists: ISLAND_LISTS,
    view: 'activity',
    task: 'Book the train to Sintra',
    other: 'Renew passport',
    viewport,
    sequence: ['scroll-down', 'to-top'],
  })),
  ...(['desktop', 'phone'] as const).map((viewport): Scenario => ({
    id: viewport === 'phone' ? 'phone-row-wrap' : 'row-wrap',
    title: `Rows and their details (${viewport})`,
    note: 'A long list (/dev/row-wrap): long and short titles, notes, comments, dates and tags in the rows’ details, which go beside the title or below it (lib/details-place.ts).',
    list: 'Rows',
    lists: ROW_LISTS,
    listView: { group: 'section', sort: 'manual', dir: 'asc' },
    task: 'Holiday: follow-ups after the trip',
    other: 'Learn the guitar',
    viewport,
    sequence: viewport === 'phone' ? ['open', 'close-back'] : ['open', 'close-escape'],
  })),
  {
    id: 'list',
    title: 'List',
    note: 'A task in the middle of a list: the row grows into the card, the rows below make room.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'desktop',
    sequence: CLOSINGS,
  },
  {
    id: 'switch-down',
    title: 'Another row below',
    note: 'With a task open, a row further down is clicked: one card closes into its row while the other grows out of its own. Each title stays itself, nothing fades or blinks (bgw3FSTF, qQ7oE5s4).',
    list: 'Inbox',
    task: 'Call the plumber',
    // (Below where the card ends: the row right under it is under the card since it has its band.)
    other: 'Book the dentist',
    viewport: 'desktop',
    sequence: [
      'open',
      'switch',
      'close-escape',
      'open',
      'close-switch',
      'close-escape',
      'open-switch',
    ],
  },
  {
    id: 'phone-upcoming',
    title: 'Phone: Upcoming, two tasks one after the other',
    note: 'In Upcoming, a task opens, Back, and another is tapped while the first still closes (or tapped twice: the first tap only closes): the second’s card opens edge to edge like the first, its row keeps its place and indent (M5lxNnu8).',
    list: 'Groceries',
    view: 'upcoming',
    lists: [
      {
        name: 'Week',
        tasks: [
          { title: 'Send the invoice', due: 'tomorrow', priority: 3, comments: 1 },
          { title: 'Ginger', due: 'tomorrow', body: 'For the tea.' },
        ],
      },
    ],
    task: 'Send the invoice',
    other: 'Ginger',
    viewport: 'phone',
    sequence: ['open', 'close-switch', 'close-back', 'open', 'switch', 'switch', 'close-back'],
  },
  {
    id: 'phone-upcoming-up',
    title: 'Phone: Upcoming, the task above tapped twice',
    note: 'As `phone-upcoming`, the other way: the lower task open, the one above tapped (it closes the card) and tapped again at once (it opens while the other still closes).',
    list: 'Groceries',
    view: 'upcoming',
    lists: [
      {
        name: 'Week',
        tasks: [
          { title: 'Send the invoice', due: 'tomorrow', priority: 3, comments: 1 },
          { title: 'Ginger', due: 'tomorrow', body: 'For the tea.' },
        ],
      },
    ],
    task: 'Ginger',
    other: 'Send the invoice',
    viewport: 'phone',
    sequence: ['open', 'switch', 'switch', 'close-back'],
  },
  {
    id: 'upcoming',
    title: 'Upcoming, two tasks one after the other',
    note: 'As `phone-upcoming`, on a desktop.',
    list: 'Groceries',
    view: 'upcoming',
    lists: [
      {
        name: 'Week',
        tasks: [
          { title: 'Send the invoice', due: 'tomorrow', priority: 3, comments: 1 },
          { title: 'Ginger', due: 'tomorrow', body: 'For the tea.' },
        ],
      },
    ],
    task: 'Send the invoice',
    other: 'Ginger',
    viewport: 'desktop',
    sequence: ['open', 'switch', 'close-escape', 'open-switch', 'close-escape'],
  },
  {
    id: 'delete',
    title: 'Deleting the open task',
    note: 'Delete in the open task’s ⋯ menu: the card folds away where it is, the rows below close up. It never shrinks into its row first, and no row blinks in and out (1z9VTC32).',
    list: 'Groceries',
    task: 'Greek yoghurt',
    other: 'Spinach',
    viewport: 'desktop',
    // (Then another task's row: the deleted one's was still going, or gone, by when it was tapped.)
    sequence: ['open', 'delete', 'switch'],
  },
  {
    id: 'list-end',
    title: 'List, at its end',
    note: 'The last rows: the card runs out of room and pushes the list up; closing gives the scroll back.',
    list: 'Groceries',
    task: 'Sparkling water',
    other: 'Coffee beans',
    viewport: 'desktop',
    scrollToEnd: true,
    sequence: CLOSINGS,
  },
  {
    id: 'long',
    title: 'Long description',
    note: 'A card taller than the list: it stops at the list’s height and scrolls inside.',
    list: 'Groceries',
    task: 'Weekend market',
    other: 'Oat milk',
    viewport: 'desktop',
    sequence: ['open', 'close-escape', 'open', 'close-outside'],
  },
  {
    id: 'sections',
    title: 'Sections',
    note: 'A task under a section heading that sticks to the top while the list scrolls.',
    list: 'Launch plan',
    task: 'Build the sync API',
    other: 'Pick a name',
    viewport: 'desktop',
    sequence: CLOSINGS,
  },
  {
    id: 'new',
    title: 'New task',
    note: 'A new task written in place (T): Escape gives it up (it folds away, and comes back in the next new task’s card); adding it (a click outside, Enter), its card shrinks into its new row, as a task’s card closes.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    newTitles: ['Saffron', 'Capers', 'Tahini'],
    viewport: 'desktop',
    sequence: ['new', 'close-escape', 'new', 'close-outside', 'new', 'add-enter'],
  },
  {
    id: 'filter',
    title: 'Filtering',
    note: 'The filter bar’s chips: a tag narrows the list to its tasks, Completed shows the done ones among them. The rows that go fold away, those that come fold open, the rest slide; tapped again it is left out, once more back.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    filterTag: 'breakfast',
    viewport: 'desktop',
    sequence: [
      'filter-tag',
      'filter-tag',
      'filter-tag',
      'filter-done',
      'filter-done',
      'filter-done',
    ],
  },
  {
    id: 'subtask',
    title: 'Subtask',
    note: 'A subtask opens in place under its parent.',
    list: 'Groceries',
    task: 'Fresh basil',
    other: 'Pasta night',
    viewport: 'desktop',
    sequence: ['open', 'close-escape', 'open', 'close-outside', 'open', 'switch'],
  },
  {
    id: 'board',
    title: 'Board',
    note: 'A card in a board column grows over the columns beside it.',
    list: 'Board',
    task: 'Write the release notes',
    other: 'Record a demo',
    viewport: 'desktop',
    sequence: CLOSINGS,
  },
  {
    id: 'board-long',
    title: 'Board: a long task',
    note: 'A card taller open than its column is closed: its column’s scroller holds its height while the card closes into its row, so the card’s edge moves in one motion, not cut off at the closed column’s end first (1uUcIOju).',
    list: 'Board',
    task: 'Collect the launch notes',
    other: 'Plan the release',
    viewport: 'desktop',
    sequence: ['open', 'close-escape', 'open', 'close-outside'],
  },
  {
    id: 'board-panel',
    title: 'Board: the details panel',
    note: 'A board whose cards open in the panel at its right (a setting): the panel slides in from the window’s edge with the board’s sheet, one edge on one clock, as beside Routines; Escape slides it back out (b67UPNpV).',
    list: 'Board',
    task: 'Write the release notes',
    other: 'Record a demo',
    viewport: 'desktop',
    prefs: { 'ensydo:board-details': '"panel"' },
    sequence: ['open', 'close-escape', 'open', 'switch'],
  },
  {
    id: 'new-inbox',
    title: 'I: a new task over the page',
    note: 'I writes a new task for the Inbox in a card floating in the middle of the screen: the page darkens behind it as it comes (4rpwDCgb), and lightens as Escape takes it away.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    newTitles: ['Call the plumber'],
    viewport: 'desktop',
    sequence: ['new-inbox', 'close-escape'],
  },
  {
    id: 'board-float',
    title: 'Board: floating card',
    note: 'A board whose cards open in a floating card beside them: another card turns the one floating card into it.',
    list: 'Board',
    task: 'Write the release notes',
    other: 'Record a demo',
    viewport: 'desktop',
    prefs: { 'ensydo:board-details': '"card"' },
    sequence: CLOSINGS,
  },
  {
    id: 'phone-note',
    title: 'Phone: note',
    note: 'The same on a phone.',
    list: 'Inbox',
    task: 'Packing list',
    other: 'Reply to Anna',
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['open', 'close-back', 'open', 'close-outside', 'open', 'switch'],
  },
  {
    id: 'phone-card-keyboard',
    title: 'Phone: a task’s card on the keyboard',
    note: 'A tall task open in place, its title tapped: the card rises onto the keyboard as one piece and goes back down with it (VmUyOShd, AVLE4wce). Here the browser’s keyboard (the page resizes); the Android app’s, which slides over the page and which the card rides with its own timing, is played by e2e-motion/card-ime.spec.ts.',
    list: 'Errands',
    lists: [ERRANDS],
    task: 'Plan the move',
    other: 'Bank',
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['open', 'keyboard-up', 'keyboard-down', 'close-back'],
  },
  {
    id: 'phone-link-switch',
    title: 'Phone: a task link opens the task far below',
    note: 'A task open in place in a long list follows the link in its description to a task out of sight below: the card goes, the list goes to the linked task and its card opens there (MheUqVbd: the user’s recording, long frames as it switched).',
    list: 'Linked',
    lists: [LINKED],
    task: 'Lots of noise when opening the garage door (second half of the morning)',
    other: 'Oil the hinges and the rollers of the garage door, both sides',
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['open', 'follow-link', 'list-back'],
  },
  {
    id: 'phone-open-parent',
    title: 'Phone: a subtask’s parent opened from its card',
    note: 'A subtask open in place, its parent’s row scrolled away above: the parent’s link at the card’s top opens the parent, whole on the screen below the status bar (XYNG44if).',
    list: 'Launch',
    lists: [LAUNCH],
    task: 'Check the links',
    other: 'Order the stickers',
    viewport: 'phone',
    scrollToEnd: true,
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['open', 'open-parent', 'close-back'],
  },
  {
    id: 'phone-card-bar',
    title: 'Phone: the bar steps aside for a task open in place',
    note: 'Opening a task in place, the bottom bar sinks and fades away (160 ms) while the card unfolds: the card holds all its buttons, with a round ✓ at the end (iDcuiHdM). The ✓, Back or a tap beside it close the card, and the bar rises back as it folds.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['open', 'close-save', 'open', 'close-back', 'open', 'close-outside'],
  },
  {
    id: 'phone-batch-bar',
    title: 'Phone: the pill turns into the batch bar',
    note: 'Picking a task (a long press) turns the bottom pill into the batch bar: its surface morphs to the bar’s shape while the pill’s buttons fade out over the batch’s coming in (PMaHQbbZ). Another row picked changes only the count. X, Back and Mark as done in its ⋯ turn it back into the pill the same way.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    // (Sorted by title: rows can't be dragged, so a long press picks at once.)
    listView: { group: 'none', sort: 'title', dir: 'asc' },
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['pick', 'pick-other', 'unpick', 'pick', 'close-back', 'pick', 'batch-done'],
  },
  {
    id: 'phone-list',
    title: 'Phone: list',
    note: 'Phones open tasks in place, edge to edge; Back closes it, a tap on another row only closes it.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['open', 'close-back', 'open', 'close-outside', 'open', 'switch'],
  },
  {
    id: 'phone-swipe-close',
    title: 'Phone: swipe to close',
    note: 'Dragging an open card past the end of what it holds moves it with the finger (swipe-close.ts, TmJ7cBb0): a short drag glides back with nothing else moving (WE9DMrcU), a long one goes off the way it was pulled, down or up, its row back in place under it (BXpyd9bC). Back still closes it into its row.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['open', 'swipe-back', 'swipe-close', 'open', 'swipe-close-up', 'open', 'close-back'],
  },
  {
    id: 'phone-full-swipe-up',
    title: 'Phone: full screen, swiped up past the end',
    note: 'A swipe up makes the open card full screen (phones have no enlarge button, VBFnoNnj); pulled on up past the end of what it holds it moves with the finger and, let go past 30 % of the screen, goes on off the top, closed and saved (lib/float-swipe.ts `upClose`).',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['open', 'swipe-close-up', 'swipe-close-up', 'open', 'close-back'],
  },
  {
    id: 'phone-full-fold',
    title: 'Phone: a long task full screen, scrolled, and back to a card',
    note: 'The user’s recording (hBvJP1vi): a long task swiped up to full screen, its text scrolled until the title folds into the line at the top, then swiped down to a card again. The line comes and goes inside the card, and nothing of the full screen stays behind as it shrinks.',
    list: 'Long task',
    lists: [
      {
        name: 'Long task',
        sections: [
          {
            name: 'Backlog',
            tasks: [
              { title: 'Clean out the fridge before the trip' },
              { title: 'Swimming lessons for the kids' },
              {
                title: 'Old flat: the deposit still misses 150–400 € in total',
                // (Long, as the user's: the card full screen still scrolls. Not FINDING: declared
                // further down.)
                body: Array.from(
                  { length: 9 },
                  (_, i) =>
                    `After the final walk-through, the landlord's letter shows the wall paint is gone from the list; what's left: the kitchen's cupboards checked again for every hinge on every door, the carpets cleaned and checked for the stains in every corner (${i + 1}).`,
                ).join('\n\n'),
                comments: 1,
              },
              { title: 'Repaint the garden gate' },
              { title: 'Return the drill' },
              { title: 'Find the spare keys' },
            ],
          },
        ],
      },
    ],
    task: 'Old flat',
    other: 'Repaint the garden gate',
    viewport: 'phone',
    theme: 'dark',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['open', 'swipe-close-up', 'swipe-close', 'close-back'],
  },
  {
    id: 'phone-sections',
    title: 'Phone: sections',
    note: 'A task under a section heading: the rows and the headings step back together while it’s open.',
    list: 'Launch plan',
    task: 'Build the sync API',
    other: 'Pick a name',
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['open', 'close-back', 'open', 'close-outside', 'open', 'switch'],
  },
  {
    id: 'phone-low',
    title: 'Phone: just above the round buttons',
    note: 'A task low on the screen: its card pushes the list up to clear the round buttons, and gives it back as it closes.',
    list: 'Groceries',
    task: 'Lentils',
    other: 'Rice',
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['open', 'close-back', 'open', 'close-outside', 'open', 'switch'],
  },
  {
    id: 'phone-new',
    title: 'Phone: new task',
    note: 'A new task written in place (+): adding it (Back, a tap outside, Enter), its card shrinks into its new row, as a task’s card closes.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    newTitles: ['Saffron', 'Capers', 'Tahini'],
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['new', 'close-back', 'new', 'close-outside', 'new', 'add-enter'],
  },
  {
    id: 'phone-new-long-section',
    title: 'Phone: new task, the first section in view a long one',
    note: 'A plain + with a long section at the top of the screen (a long list, its Completed shown): the task goes to that section’s end (ZxXsCbuv), out of sight: its card floats over the page, the list stays where it is, and once it’s added the list scrolls to its row (HsQVRTru); the sidebar stays shut (SP0QQXys, 2026-10-29).',
    list: 'Long section',
    lists: [
      {
        name: 'Long section',
        sections: [
          {
            name: 'Todo',
            tasks: Array.from({ length: 40 }, (_, i) => ({ title: `Thing to do ${i + 1}` })),
          },
        ],
      },
    ],
    task: 'Thing to do 1',
    other: 'Thing to do 2',
    newTitles: ['Write it down', 'And this'],
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['new', 'close-back', 'new', 'add-enter'],
  },
  {
    id: 'phone-new-floating-keyboard',
    title: 'Phone: floating new task on the keyboard',
    note: 'The new task’s card floats over the page right above the keyboard (SeTBvZgG). The first time it starts at the screen’s bottom and glides up onto the keyboard when the page resizes for it, without a jump; the next time it goes straight to where the keyboard ended, and nothing moves when the keyboard is up (AdUlO6IO).',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    newTitles: ['Saffron', 'Capers'],
    viewport: 'phone',
    listView: { group: 'none', sort: 'title', dir: 'asc' },
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: [
      'new',
      'keyboard-up',
      'add-enter',
      'keyboard-down',
      'new',
      'keyboard-up',
      'close-back',
      'keyboard-down',
    ],
  },
  {
    id: 'phone-new-floating',
    title: 'Phone: new task floating over the page',
    note: 'A list sorted by title: + can’t write the new task in its place, so its card floats over the page. It unfolds on its own: nothing else moves, the closed sidebar least of all (SP0QQXys, xOkgdzHH).',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    newTitles: ['Saffron', 'Capers'],
    viewport: 'phone',
    listView: { group: 'none', sort: 'title', dir: 'asc' },
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['new', 'close-back', 'new', 'add-enter'],
  },
  {
    id: 'sidebar',
    title: 'Folding the sidebar',
    note: 'The button at its foot folds the sidebar away, the round one at the window’s bottom left brings it back: the sidebar slides, and the list takes the room.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'desktop',
    sequence: ['sidebar-fold', 'sidebar-fold'],
  },
  {
    id: 'sidebar-tool',
    title: 'Switching tools in the sidebar',
    note: 'From Habits, Tasks in the sidebar’s head shows the lists and the list, and Habits its own again: the sidebar stays where it is, and the list pane beside it too (hr8Ym8Yn: when the sidebar came and went with the Tasks tool, the pane snapped to its place and the sidebar’s inside came after).',
    list: 'Groceries',
    view: 'habits',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'desktop',
    // The cards, as before Table was the default
    prefs: { 'ensydo:habits-view': '"year"' },
    theme: 'dark',
    sequence: ['sidebar-tool', 'sidebar-tool'],
  },
  {
    id: 'due-panels',
    title: 'The date menu’s panels',
    note: 'In a task’s date menu, Time (or Reminder, Repeat) takes the menu’s place with its own panel, and Back returns; the menu changes its height with it.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bread',
    viewport: 'desktop',
    sequence: ['open', 'due-open', 'due-panel', 'due-back'],
  },
  {
    id: 'phone-due-panels',
    title: 'The date sheet’s panels, on a phone',
    note: 'On a phone the date menu is a sheet: its top edge moves with the panel’s height, the handle along.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bread',
    viewport: 'phone',
    sequence: ['open', 'due-open', 'due-panel', 'due-back'],
  },
  {
    id: 'phone-routine-pages',
    title: 'The New routine sheet’s pages, on a phone',
    note: 'In New routine, a row (How often) opens its page in the sheet’s place, and Back returns to the rows: the old page fades out, the new one slides in from its side, and the sheet’s top edge moves with the height, the handle along (as the date sheet’s panels).',
    list: 'Groceries',
    view: 'habits',
    task: 'Read 20 pages',
    other: 'Stretch',
    viewport: 'phone',
    sequence: ['routine-new', 'routine-page', 'routine-back'],
  },
  {
    id: 'phone-routine-resize',
    title: 'The New routine sheet changing its height, on a phone',
    note: 'In New routine, Chore takes How much away and Do brings it back; on How often, Custom… opens its choices below. The sheet’s top edge moves with the height, the rows glide to their places, what comes fades in and what goes fades out where it was.',
    list: 'Groceries',
    view: 'habits',
    task: 'Read 20 pages',
    other: 'Stretch',
    viewport: 'phone',
    sequence: [
      'routine-new',
      'routine-kind',
      'routine-kind',
      'routine-page',
      'routine-custom',
      'routine-back',
    ],
  },
  {
    id: 'phone-move',
    title: 'The Move to sheet’s levels, on a phone',
    note: 'In Move to, a list with sections opens in the lists’ place, and Back returns; the sheet’s top edge moves with the level’s height.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bread',
    viewport: 'phone',
    sequence: ['open', 'move-open', 'move-into', 'move-back'],
  },
  {
    id: 'move-section',
    title: 'Moved to another section',
    note: 'Move to with another section of its own list: the card closes into its row first, which then slides to that section (not scrolled to); Undo offers to show it there.',
    list: 'Launch plan',
    task: 'Build the sync API',
    other: 'Pick a name',
    viewport: 'desktop',
    moveTo: 'Ship',
    sequence: ['open', 'move-open', 'move-into', 'move-section'],
  },
  {
    id: 'phone-move-section',
    title: 'Phone: moved to another section',
    note: 'The Move to sheet, a section of the task’s own list: the sheet and the card close, then the row slides to that section.',
    list: 'Launch plan',
    task: 'Build the sync API',
    other: 'Pick a name',
    viewport: 'phone',
    moveTo: 'Ship',
    sequence: ['open', 'move-open', 'move-into', 'move-section'],
  },
  {
    id: 'list-switch',
    title: 'Another list from the sidebar',
    note: 'The old list goes at once; the new one, there at once, just fades in (soft fade, 8izG2YQm). Back goes with its nudge only, not the fade on top.',
    list: 'Groceries',
    otherList: 'Launch plan',
    task: 'Oat milk',
    other: 'Bread',
    viewport: 'desktop',
    sequence: ['sidebar-list', 'sidebar-list', 'list-back'],
  },
  {
    id: 'phone-list-switch',
    title: 'Phone: another list from Browse and Search',
    note: 'A list picked in Browse fades in as the card shrinks back into the bar; one picked from Search’s recent lists does the same.',
    list: 'Groceries',
    otherList: 'Launch plan',
    task: 'Oat milk',
    other: 'Bread',
    viewport: 'phone',
    sequence: ['menu-places', 'places-list', 'menu-go', 'go-recent'],
  },
  {
    id: 'phone-search',
    title: 'Phone: the floating search from Search',
    note: 'The search bar in the Search card: the search comes loose in the card’s place and the bar goes out of the way at once (FloatSearch), the page staying shaded throughout (YNMvJjmV: the shade went and came back).',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bread',
    viewport: 'phone',
    sequence: ['menu-go', 'go-search', 'close-back'],
  },
  {
    id: 'phone-settings',
    title: 'Phone: Settings from Browse',
    note: 'Settings in the Browse card’s head: the settings sheet rises while the card shrinks back into the bar, the page shaded throughout (FLb2zovY, as phone-search; Settings was in Me until the slot bar, Ovy1Kd6n).',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bread',
    viewport: 'phone',
    sequence: ['menu-places', 'browse-settings', 'close-back'],
  },
  {
    id: 'phone-account',
    title: 'Phone: your account from Browse',
    note: 'Your name in the Browse card’s head (what Me was before the slot bar, Ovy1Kd6n): the account sheet rises while the card shrinks back into the bar, the page shaded throughout (as phone-settings).',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bread',
    viewport: 'phone',
    sequence: ['menu-places', 'browse-account', 'close-back'],
  },
  {
    id: 'panel-snap',
    title: 'The task panel widened past the snap',
    note: 'A wide window (1920 px), the list in the middle, a task in the panel beside it. Its left edge dragged to the left: the panel widens to the window’s edge, then the list narrows from its right; once it gave up as much as there’s room left of the sidebar, the sidebar and the list glide to the left (the list at its width again, the panel staying). Dragged back, they glide back to the middle (gjwzs0xU).',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bread',
    viewport: 'desktop',
    size: { width: 1920, height: 900 },
    prefs: { 'ensydo:task-details': '"panel"', 'ensydo:detail-card-width': '400' },
    sequence: ['open', 'panel-widen', 'panel-narrow'],
  },
  {
    id: 'pane',
    title: 'The details panel',
    note: 'With the details in a panel beside the list (a setting), a task opens there; Escape closes it; another task replaces it.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bread',
    viewport: 'desktop',
    prefs: { 'ensydo:task-details': '"panel"' },
    sequence: ['open', 'close-escape', 'open', 'switch'],
  },
  {
    id: 'habits',
    title: 'A habit’s details beside the cards',
    note: 'A habit card opens its details in a panel beside the cards, which make room; clicked again, it closes and they take the room back.',
    list: 'Groceries',
    view: 'habits',
    task: 'Read 20 pages',
    other: 'Stretch',
    viewport: 'desktop',
    // The cards, as before Table was the default
    prefs: { 'ensydo:habits-view': '"year"' },
    sequence: ['habit-open', 'habit-open'],
  },
  {
    id: 'calendar-plan',
    title: 'Calendar: Plan mode comes and goes',
    note: 'Plan mode by P, the Plan button, Escape and To schedule’s X: To schedule is a column of its own beside the page, as the sidebar is, and glides in and out as it does, the days laid out for the room left on every frame (vIohy5ee: the uncovering and cross-fade read as half-done; OVKYVBvW: made at once, the days jumped by its width).',
    list: 'Groceries',
    view: 'calendar',
    task: 'Read 20 pages',
    other: 'Stretch',
    viewport: 'desktop',
    sequence: ['plan-key', 'close-escape', 'plan-button', 'plan-button', 'plan-key', 'plan-close'],
  },
  {
    id: 'phone-calendar-plan',
    title: 'Phone calendar: the Planning and placing bars',
    note: 'Schedule: the header’s Plan button turns Plan mode on (the agenda cross-fades to show free time, the Planning bar rises above the pill); Open plan, a task: the bar turns into the placing one; Cancel turns it back; Done drops it (DW4evYAm; Plan in the header since vIohy5ee).',
    list: 'Groceries',
    view: 'calendar',
    task: 'Read 20 pages',
    other: 'Stretch',
    viewport: 'phone',
    sequence: ['plan-button', 'plan-sheet', 'plan-pick', 'place-cancel', 'plan-done'],
  },
  {
    id: 'list-habit',
    title: 'A list’s habit opened in place',
    note: 'Tasks open in place (the default): a habit row above the list’s tasks opens its details in a sheet from the right, over the list (which stays as it is); Escape closes it.',
    list: 'Groceries',
    habitsIn: [{ list: 'Groceries', name: 'Water the plants' }],
    task: 'Water the plants',
    other: 'Bread',
    viewport: 'desktop',
    sequence: ['list-habit-open', 'close-escape', 'list-habit-open', 'close-escape'],
  },
  {
    id: 'phone-habits-stuck',
    title: 'Phone: a task under habits whose heading sticks',
    note: 'The list scrolled so the habits’ heading sticks with two habits under it; a task below opens and closes: the habits scroll on under their heading, never above it, and step back with the rows (93Qnlj35, gSNpy43O).',
    list: 'Launch plan',
    habitsIn: [
      { list: 'Launch plan', name: 'Stand-up notes' },
      { list: 'Launch plan', name: 'Inbox zero' },
      { list: 'Launch plan', name: 'Check the build' },
      { list: 'Launch plan', name: 'Water the plants' },
    ],
    scrollBy: 120,
    task: 'Pick a name',
    other: 'Sketch the logo',
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['open', 'close-back', 'open', 'close-outside'],
  },
  {
    id: 'phone-list-habit',
    title: 'Phone: a list’s habit opened in place',
    note: 'A habit row above the list’s tasks opens its details in a sheet over the list; Back closes it.',
    list: 'Groceries',
    habitsIn: [{ list: 'Groceries', name: 'Water the plants' }],
    task: 'Water the plants',
    other: 'Bread',
    viewport: 'phone',
    sequence: ['list-habit-open', 'close-back'],
  },
  {
    id: 'habit-drag',
    title: 'Dragging a habit into another category',
    note: 'A habit card dragged onto a card in the Evening category and dropped: the cards make room while it’s held, the copy lands in its new place, and nothing jumps as the saved order is read back.',
    list: 'Groceries',
    view: 'habits',
    task: 'Read 20 pages',
    other: 'No sugar',
    viewport: 'desktop',
    prefs: { 'ensydo:habits-view': '"week"' },
    sequence: ['habit-drag'],
  },
  {
    id: 'phone-habit-drag',
    title: 'Phone: dragging a habit into another category',
    note: 'The same as Dragging a habit into another category, on a phone (Week view).',
    list: 'Groceries',
    view: 'habits',
    task: 'Read 20 pages',
    other: 'No sugar',
    viewport: 'phone',
    sequence: ['habit-drag'],
  },
  {
    id: 'phone-fab-drag',
    title: 'Phone: dragging + into the list',
    note: 'The + button dragged up into the list: the rows part where the new task would go, the room follows the finger past two rows, and let go, the outline turns into the new task’s card.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'phone',
    sequence: ['fab-drag', 'close-back'],
  },
  {
    id: 'phone-fab-hold',
    title: 'Phone: holding +',
    note: 'The + button held still (iDxDy60T, FFDjCKKn): its menu grows out of it, the + springs back without a drag; Note writes a note in place, Back adds nothing.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: ['fab-hold', 'close-back', 'fab-hold', 'fab-note', 'close-back'],
  },
  {
    id: 'phone-header-menu',
    title: 'Phone: the header’s ⋯',
    note: 'The header’s ⋯: the list’s sheet comes up from the bottom, closed by Back; Add in it turns the sheet to its choices, and Back takes it back.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'phone',
    sequence: ['header-more', 'close-back', 'header-more', 'header-page', 'close-back'],
  },
  {
    id: 'phone-fab-sections',
    title: 'Phone: dragging + across a section heading',
    note: 'The + button dragged up over a section heading onto the last task above it, then back down across the heading: the room and its outline move from spot to spot, never back and forth while the finger goes one way.',
    list: 'Launch plan',
    task: 'Landing page',
    other: 'Sketch the logo',
    viewport: 'phone',
    sequence: ['fab-drag', 'close-back'],
  },
  {
    id: 'phone-activity',
    title: 'Phone: swiping a notification away',
    note: 'Someone comments: their card comes at the top. Nudged sideways and let go, it goes back home; swiped sideways or up, it follows the finger, fading, and flies off from there that way, without a pop at the end.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'phone',
    sequence: [
      'activity-in',
      'activity-nudge',
      'activity-swipe',
      'activity-in',
      'activity-swipe-up',
    ],
  },
  {
    id: 'activity',
    title: 'Swiping a notification away',
    note: 'Someone comments: their card comes in the top right corner. Dragged sideways with the mouse a little and let go, it goes back home; dragged right or up, it flies off from there that way.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'desktop',
    sequence: [
      'activity-in',
      'activity-nudge',
      'activity-swipe',
      'activity-in',
      'activity-swipe-up',
    ],
  },
  {
    id: 'phone-undo',
    title: 'Phone: Undo on the bar',
    note: 'Undo comes on its card above the bar (ScOtX8Qb): it pops in from the bar’s left end. A card opens from the bar (Undo fades out of its way) and closes back, and Undo goes: its card pops out.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'phone',
    sequence: ['undo-in', 'menu-places', 'menu-again', 'undo-out'],
  },
  {
    id: 'phone-menus',
    title: 'Phone: the bar’s cards',
    note: 'The bar grows up into a card and shrinks back into the pill: one surface, so the end of a close mustn’t jump. Browse opened and closed by its button, Search closed by a tap above it, Browse changed to Search, closed by Back; the header’s View opened, closed by Back; a slot held (its card), closed by a tap above it. Then Search pulled down like a sheet: a little (it springs back), then most of the way (it closes, BlcFu6D2).',
    list: 'Launch plan',
    task: 'Build the sync API',
    other: 'Pick a name',
    viewport: 'phone',
    sequence: [
      'menu-places',
      'menu-again',
      'menu-go',
      'menu-outside',
      'menu-places',
      'menu-other',
      'close-back',
      'slot-hold',
      'menu-outside',
      'menu-go',
      'menu-pull-back',
      'menu-pull',
    ],
  },
  {
    id: 'phone-board',
    title: 'Phone: board',
    note: 'A board on a phone, scrolled to its second column: the column takes the screen, the card spans it.',
    list: 'Board',
    task: 'Write the release notes',
    other: 'Review the onboarding',
    viewport: 'phone',
    // (Its task is in the second column, off the screen at first: GW6ANDQl.)
    setup: ['board-next'],
    sequence: ['open', 'close-back', 'open', 'close-outside'],
  },
  {
    id: 'phone-board-open',
    title: 'Phone: board, a card in the first column',
    note: 'Its card rises from its board card as one piece and goes back down into it (azenI0jP).',
    list: 'Board',
    task: 'Record a demo',
    other: 'Fix the typo',
    viewport: 'phone',
    sequence: ['open', 'close-back', 'open', 'close-outside', 'open', 'close-switch', 'close-back'],
  },
  {
    id: 'check',
    title: 'Checking off',
    note: 'The checkbox in a row: the wash grows out of it, the row fades and folds away while those below close up, and it comes back in Completed. Then C with a task open: its card closes into its row first.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Eggs',
    viewport: 'desktop',
    sequence: ['check', 'switch', 'complete-key'],
  },
  {
    id: 'phone-check',
    title: 'Phone: checking off',
    note: 'The same on a phone: a tap on the checkbox.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Eggs',
    viewport: 'phone',
    sequence: ['check'],
  },
  {
    id: 'phone-check-last',
    title: 'Phone: checking off the last task',
    note: 'The same on a phone, Completed in a section at the end.',
    list: 'Errands',
    task: 'Post the letter',
    other: 'Water the plants',
    viewport: 'phone',
    listLook: { showDone: true, doneSection: true },
    sequence: ['check'],
  },
  {
    id: 'phone-fold',
    title: 'Phone: folding a section',
    note: 'The same on a phone.',
    list: 'Launch plan',
    task: 'Build the sync API',
    other: 'Pick a name',
    foldSection: 'Design',
    viewport: 'phone',
    sequence: ['fold-section', 'fold-section'],
  },
  {
    id: 'checklist',
    title: 'A task’s checklist',
    note: 'In an open task: a line ticked waits a moment, then folds away into Completed (open, the rest of the card staying where it is); Completed folds away and open, what’s below sliding; a line dragged by its grip at the right.',
    list: 'Picnic',
    lists: [PICNIC],
    task: 'Pack the picnic basket',
    other: 'Blanket',
    viewport: 'desktop',
    setup: ['open'],
    // (Ticking and folding Completed snapped the card's edge and the rows below,
    // qS7e3aLy.)
    sequence: [
      'checklist-check',
      'checklist-fold',
      'checklist-check',
      'checklist-fold',
      'checklist-drag',
    ],
  },
  {
    id: 'phone-checklist',
    title: 'Phone: a task’s checklist',
    note: 'The same on a phone, where a line has no handle: held a moment, it’s dragged (the check drags with a mouse: by the grip then).',
    list: 'Picnic',
    lists: [PICNIC],
    task: 'Pack the picnic basket',
    other: 'Blanket',
    viewport: 'phone',
    setup: ['open'],
    // (Ticking and folding Completed snapped the card's edge and the rows below,
    // qS7e3aLy.)
    sequence: [
      'checklist-check',
      'checklist-fold',
      'checklist-check',
      'checklist-fold',
      'checklist-drag',
    ],
  },
  {
    id: 'sync',
    title: 'Rows coming and going by sync',
    note: 'Another device adds a task at the top and trashes one in the middle: the rows make room and close up, the new one comes in, the trashed one goes.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'desktop',
    sequence: ['sync-add', 'sync-remove'],
  },
  {
    id: 'phone-sync',
    title: 'Phone: rows coming and going by sync',
    note: 'The same on a phone.',
    list: 'Groceries',
    task: 'Oat milk',
    other: 'Bananas',
    viewport: 'phone',
    sequence: ['sync-add', 'sync-remove'],
  },
  {
    id: 'drag-past-subtasks',
    title: 'Dragging a row past a task with subtasks',
    note: 'A row dragged down past a task with subtasks: the task and its subtask rows make room together, the subtasks don’t jump to their new place (DZsoMOsN).',
    list: 'Groceries',
    task: 'Spinach',
    other: 'Fresh basil',
    viewport: 'desktop',
    sequence: ['drag-row'],
  },
  {
    id: 'drag-past-completed',
    title: 'Dragging a row past completed ones',
    note: 'Completed tasks shown in their places: a row dragged down past open and completed ones has them all make room together, gliding, and lands where it was held (wfgdxuBA).',
    list: 'Moving out',
    lists: [
      {
        name: 'Moving out',
        tasks: [
          { title: 'Pack the books' },
          { title: 'Order boxes', done: true },
          { title: 'Cancel the power' },
          { title: 'Tell the bank', done: true },
          { title: 'Clean the oven' },
          { title: 'Return the keys' },
        ],
      },
    ],
    task: 'Pack the books',
    other: 'Clean the oven',
    viewport: 'desktop',
    listLook: { showDone: true, doneSection: false },
    sequence: ['drag-row'],
  },
  {
    id: 'drag-grouped',
    title: 'Dragging a row into another group',
    note: 'A list grouped by priority: the High row dragged down. The empty priorities show up as headings without moving the row, it’s dropped into No priority among its rows and takes that; what makes room glides, and nothing jumps as it lands and the empty headings go.',
    list: 'Launch plan',
    listView: { group: 'priority', sort: 'manual', dir: 'asc' },
    task: 'Build the sync API',
    other: 'Pick a name',
    viewport: 'desktop',
    sequence: ['drag-row'],
  },
  {
    id: 'quick-edit',
    title: 'Dropping a task on Quick edit',
    note: 'A row dragged down to the bottom of the list pane: Quick edit fades in there, lights up under the task, opens into the common changes after a short hold while the copy shrinks above the pointer, and let go on Complete the task is checked off as with its checkbox.',
    list: 'Groceries',
    task: 'Rice',
    other: 'Lentils',
    rowAt: 'center',
    viewport: 'desktop',
    sequence: ['quick-edit'],
  },
  {
    id: 'board-drag',
    title: 'Dragging a card on a board',
    note: 'A card dragged into the next column: the cards there make room, and it lands among them.',
    list: 'Board',
    task: 'Record a demo',
    other: 'Write the release notes',
    viewport: 'desktop',
    sequence: ['drag-across'],
  },
  {
    id: 'phone-drag-into-folded',
    title: 'Phone: dragging a row into a folded section',
    note: 'The dragged row enters a folded section on its way: the section grows to the row’s height while the one it left shrinks by it, and nothing below moves (hbD8nKD8).',
    list: 'Launch plan',
    task: 'Landing page',
    other: 'Sign-up flow',
    viewport: 'phone',
    foldSection: 'Build',
    setup: ['fold-section'],
    sequence: ['drag-row'],
  },
  ...(['phone', 'desktop'] as const).flatMap((viewport) =>
    (['list', 'board', 'below'] as const).map((layout): Scenario => ({
      id: `${viewport}-rich-${layout === 'list' ? 'open' : layout}`,
      title: `${viewport === 'phone' ? 'Phone' : 'Desktop'}: a task with a formatted description${layout === 'board' ? ', on a board' : layout === 'below' ? ', its row’s details on a line of their own' : ''}`,
      note: 'A long moving task (3BNAaCJW, oXynJnwB): a link to a task as a chip, code, a list. As its card rises from its row, the description’s lines stay as they are, the checkbox grows from its row’s size, and the row’s icons fade out (and back in as it closes). What else the card holds fades out as it closes (qK4fVKDW).',
      list: 'Moving',
      lists: [
        layout === 'board'
          ? { name: 'Moving', layout, sections: [{ name: 'Todo', tasks: RICH_TASKS }] }
          : { name: 'Moving', tasks: layout === 'below' ? RICH_BELOW : RICH_TASKS },
      ],
      task: 'Move: internet at the new flat',
      other: 'Move 6: the cellar',
      viewport,
      ...(viewport === 'phone' ? { prefs: { 'ensydo:phone-details': '"inline"' } } : {}),
      sequence:
        viewport === 'phone'
          ? ['open', 'close-escape', 'open', 'close-back', 'open', 'close-outside']
          : ['open', 'close-escape', 'open', 'close-outside'],
    })),
  ),
];

/**
 * Scenarios motion.spec.ts doesn't play: a wide board, its columns reflowing as the sidebar is
 * dragged wider or narrower (e2e-motion/sidebar-resize.spec.ts, Z4RkW8M7).
 */
const WIDE_BOARD_COLUMNS = [
  ['Ideas', 7],
  ['Backlog', 24],
  ['This week', 9],
  ['Doing', 4],
  ['Review', 6],
  ['Blocked', 3],
  ['Shipped', 18],
  ['Later', 12],
] as const;
const WIDE_TITLES = [
  'Write the release notes',
  'Record a demo',
  'Update the screenshots',
  'Fix the typo on the pricing page',
  'Review the onboarding',
  'Ask Ana about the export',
  'Clean up the old branches',
  'Plan the next sprint',
  'Answer the support mail',
  'Sketch the new settings page',
  'Move the backups to the new disk',
  'Try the calendar on a tablet',
];
const WIDE_TAGS = [['design'], ['bug'], [], ['web'], [], ['design', 'web'], []];

/** An area with four lists, three of them with sections (owXoeCwF) */
const WORK_AREA: DemoList[] = [
  { name: 'Work', isArea: true, icon: 'lucide:briefcase', color: 'indigo' },
  {
    name: 'Website relaunch',
    area: 'Work',
    icon: 'lucide:palette',
    color: 'purple',
    sections: [
      {
        name: 'Design',
        tasks: [
          { title: 'Moodboard for the new look', tags: ['design'], in: 1 },
          { title: 'Pick the typeface', subtasks: ['Try Inter', 'Try Söhne'] },
        ],
      },
      {
        name: 'Build',
        tasks: [
          { title: 'Set up the new CMS', priority: 3, in: 3 },
          {
            title: 'Move the blog posts over',
            checklist: [{ text: '2024', done: true }, { text: '2025' }],
          },
          { title: 'Redirects for the old URLs' },
        ],
      },
      { name: 'Launch', tasks: [{ title: 'Announce it in the newsletter', deadline: 10 }] },
    ],
  },
  {
    name: 'Hiring',
    area: 'Work',
    icon: 'lucide:users-round',
    color: 'teal',
    sections: [
      {
        name: 'Sourcing',
        tasks: [
          { title: 'Post the frontend role', tags: ['hiring'] },
          { title: 'Ask Ana for referrals' },
        ],
      },
      {
        name: 'Interviews',
        tasks: [
          { title: 'Call with Jonas', in: 0, time: '14:00' },
          { title: 'Take-home review: Mira', comments: 2 },
        ],
      },
      { name: 'Offer', tasks: [] },
    ],
  },
  {
    name: 'Ops',
    area: 'Work',
    icon: 'lucide:server',
    color: 'orange',
    tasks: [
      { title: 'Renew the TLS certificate', deadline: 4, priority: 5 },
      { title: 'Rotate the backup keys', repeat: 'monthly' },
      { title: 'Check the disk alerts' },
    ],
  },
  {
    name: 'Q1 planning',
    area: 'Work',
    icon: 'lucide:flag',
    color: 'pink',
    sections: [
      {
        name: 'Ideas',
        tasks: [{ title: 'Offline mode for the app' }, { title: 'A yearly report' }],
      },
      { name: 'Committed', tasks: [{ title: 'Budget for Q1', in: 7, priority: 3 }] },
    ],
  },
];

/** Scenarios of the labs and specs only: nothing to play (`sequence: []`). */
const LABS: Scenario[] = [
  // The area board (owXoeCwF + xzcBUHPB): an area shown as a board, a column
  // per list with its sections inside.
  ...(['desktop', 'phone'] as const).map((viewport): Scenario => ({
    id: viewport === 'phone' ? 'phone-area-board' : 'area-board',
    title: `An area's board (${viewport})`,
    note: 'An area with four lists as a board: a column per list, each with its sections (owXoeCwF); Column width in View options (xzcBUHPB).',
    list: 'Work',
    lists: WORK_AREA,
    listLook: { layout: 'board' },
    task: 'Set up the new CMS',
    other: 'Call with Jonas',
    viewport,
    sequence: [],
  })),
  // The Pill plus lab (/dev/pill-plus, qmIbds9u): the demo lists on a phone, opening on the Inbox
  {
    id: 'phone-pill-plus',
    title: 'Pill plus (phone)',
    note: 'The demo lists and the Work area for /dev/pill-plus; opens on the Inbox.',
    list: 'Inbox',
    lists: WORK_AREA,
    task: 'Packing list',
    other: 'Reply to Anna',
    viewport: 'phone',
    prefs: { 'ensydo:phone-details': '"inline"' },
    sequence: [],
  },
  // The text tuner (/dev/type-tune): the demo lists, its packing task with a description too, so
  // a checklist and a description can be tuned against the rows
  {
    id: 'type-tune',
    title: 'Text tuner',
    note: 'The demo lists for /dev/type-tune; Pack the bag holds a checklist and a description.',
    list: 'Lisbon in December',
    lists: ISLAND_LISTS.map((l) => ({
      ...l,
      sections: l.sections?.map((sec) => ({
        ...sec,
        tasks: sec.tasks.map((t) =>
          t.title === 'Pack the bag'
            ? {
                ...t,
                body: 'Carry-on only, the airline allows 8 kg. Check the weather the day before: December can be wet.',
              }
            : t,
        ),
      })),
    })),
    task: 'Pack the bag',
    other: 'Renew passport',
    rowAt: 'center',
    viewport: 'desktop',
    sequence: [],
  },
  // The list look lab (/dev/list-look): a busy shared list, its rows tuned live (ListLookTuner)
  ...(['desktop', 'phone'] as const).map((viewport): Scenario => ({
    id: viewport === 'phone' ? 'phone-busy-list' : 'busy-list',
    title: `A busy list (${viewport})`,
    note: 'One shared list where nearly every row carries dates, deadlines, repeats, tags, people, counts and marks (/dev/list-look).',
    list: 'Busy week',
    lists: BUSY_LISTS,
    listView: { group: 'section', sort: 'manual', dir: 'asc' },
    task: 'Press kit',
    other: 'Status page',
    viewport,
    sequence: [],
  })),
  // A task (Fymwkn0o) with a description ending in blank lines and a `&nbsp;`, the
  // empty paragraphs the editor makes of them. The stand-in drew them with no height, so the card
  // grew by two lines once the editor came (e2e-motion/description-standin.spec.ts).
  ...(['desktop', 'phone'] as const).map((viewport): Scenario => ({
    id: `${viewport}-blank-tail`,
    title: `${viewport === 'phone' ? 'Phone' : 'Desktop'}: a description ending in blank lines`,
    note: 'Its empty paragraphs keep their lines from the first frame on; nothing below moves when the editor comes (Fymwkn0o).',
    list: 'Garden',
    lists: [
      {
        name: 'Garden',
        sections: [
          {
            name: 'Front',
            tasks: [
              {
                title: 'Plant tulips along the path in October',
                body: 'The neighbour’s is bigger, see the pictures \n\n\n\n&nbsp;',
              },
              { title: 'Maybe a low hedge around the vegetable patch?' },
              { title: 'A bench for the corner by the shed' },
            ],
          },
        ],
      },
    ],
    task: 'Plant tulips along the path in October',
    other: 'Maybe a low hedge around the vegetable patch?',
    viewport,
    ...(viewport === 'phone' ? { prefs: { 'ensydo:phone-details': '"inline"' } } : {}),
    sequence: [],
  })),
  // A real-world shape (SximaIG3): a description ending in a list of links and a blank line (as the
  // editor writes one it keeps after a list). Read, that's an empty line after the list, which
  // the editor hides (trailing-line.ts); the stand-in drew it a line high, so the card's foot
  // moved up a line once the editor came.
  ...(['desktop', 'phone'] as const).map((viewport): Scenario => ({
    id: `${viewport}-list-tail`,
    title: `${viewport === 'phone' ? 'Phone' : 'Desktop'}: a description ending in a list`,
    note: 'No empty line after the list, from the first frame on; nothing below moves when the editor comes (SximaIG3).',
    list: 'Errands',
    lists: [
      {
        name: 'Errands',
        tasks: [
          {
            title: 'Bike shops',
            body: 'Bike shops https://example.com/atlas\n\n- https://example.com/one\\\n  Open on Sundays\n- City centre\\\n  https://example.com/two\n\n',
          },
          { title: 'Pick up the bike' },
          { title: 'Return the library books' },
        ],
      },
    ],
    task: 'Bike shops',
    other: 'Pick up the bike',
    viewport,
    ...(viewport === 'phone' ? { prefs: { 'ensydo:phone-details': '"inline"' } } : {}),
    sequence: [],
  })),
  {
    id: 'wide-board',
    title: 'A wide board',
    note: 'Eight columns, some long: a big board for the pane to reflow while the sidebar is resized.',
    list: 'Roadmap',
    lists: [
      {
        name: 'Roadmap',
        layout: 'board',
        sections: WIDE_BOARD_COLUMNS.map(([name, count], c) => ({
          name,
          tasks: Array.from({ length: count }, (_, i) => ({
            title: WIDE_TITLES[(i * 5 + c * 3) % WIDE_TITLES.length]!,
            tags: WIDE_TAGS[(i + c) % WIDE_TAGS.length],
            priority: (i + c) % 5 === 0 ? 1 : undefined,
            due: (i + 2 * c) % 6 === 0 ? 'tomorrow' : undefined,
          })),
        })),
      },
    ],
    task: 'Write the release notes',
    other: 'Record a demo',
    viewport: 'desktop',
    sequence: [],
  },
  ...(['desktop', 'phone'] as const).map((viewport): Scenario => ({
    id: viewport === 'phone' ? 'phone-islands' : 'islands',
    title: `Islands (${viewport})`,
    note: 'The islands lab (/dev/islands): the demo lists and the showcase, with colourful lists long enough to scroll under the floating surfaces in every view.',
    list: 'Lisbon in December',
    lists: ISLAND_LISTS,
    showcase: true,
    task: 'Book the train to Sintra',
    other: 'Renew passport',
    viewport,
    // (Desktop: tasks open in the side panel, as the user has it.)
    prefs:
      viewport === 'phone'
        ? { 'ensydo:phone-details': '"inline"' }
        : { 'ensydo:task-details': '"panel"' },
    sequence: [],
  })),
];

/**
 * What `pnpm motion:check` plays (motion.spec.ts), by surface: about one scenario per surface and
 * device, and those that guard a bug of their own the runtime's self-checks can't see. The cut
 * (docs/decisions/one-motion-runtime.md, "The cut"): a jump at the start or
 * the end, a pop, stacking, two animations on one element are the runtime's to catch now
 * (self-check.ts, in every scenario and in `pnpm test:e2e:motion`) and the planners' unit tests'.
 * The other scenarios stay on the stage, for the playground, the labs and the e2e-motion specs
 * that set up on them. The gating's surfaces (packages/release src/motion-gating.ts SURFACES)
 * each keep scenarios here (scenarios.test.ts).
 */
export const SMOKE: Record<string, readonly string[]> = {
  'rows coming and going': ['sync', 'phone-sync'],
  'checking off': ['check', 'phone-check'],
  'a checklist in the card': ['checklist', 'phone-checklist'],
  moving: ['move-section', 'phone-move-section'],
  'filters and folds': ['filter', 'phone-fold'],
  // (drag-past-subtasks: DZsoMOsN; phone-drag-into-folded: hbD8nKD8)
  'dragging rows': ['drag-grouped', 'drag-past-subtasks', 'quick-edit', 'phone-drag-into-folded'],
  'dragging on a board': ['board-drag'],
  // (phone-fab-hold: + springs back, its menu comes, iDxDy60T, FFDjCKKn)
  'dragging +': ['phone-fab-sections', 'phone-fab-hold'],
  // Every way to close it, in a long list.
  'the card, desktop': ['path-long-desktop', 'list-end', 'delete', 'board-long'],
  // (low-cold: the editor not loaded yet, a long task low on the screen; upcoming: M5lxNnu8)
  'the card, phone': ['path-long-middle', 'path-long-low-cold', 'phone-upcoming'],
  'the card ridden by a finger, phone': ['phone-swipe-close', 'phone-full-swipe-up'],
  'the card on a board, phone': ['phone-board-open'],
  'the new task’s card in place': ['new', 'phone-new'],
  'the new task’s card floating': ['new-inbox', 'phone-new-floating'],
  'the new task’s card on the keyboard': ['phone-new-floating-keyboard'],
  'the date menu and sheet': ['due-panels', 'phone-due-panels'],
  sheets: ['list-habit', 'phone-header-menu'],
  'the phone bar and its cards': ['phone-menus', 'phone-card-bar', 'phone-batch-bar'],
  undo: ['phone-undo'],
  // (phone-section-pill: the pill's section row, a surface none of the others plays; 3KkysFsI)
  'islands and panes': ['panel-snap', 'pane', 'phone-section-pill'],
  'list switching': ['list-switch', 'phone-list-switch'],
  calendar: ['calendar-plan', 'phone-calendar-plan'],
  habits: ['habits', 'habit-drag', 'phone-habit-drag', 'phone-list-habit'],
  activity: ['activity', 'phone-activity'],
};
const smoke = new Set(Object.values(SMOKE).flat());

/** The scenarios `pnpm motion:check` plays (`SMOKE`), in the stage's order */
export const SCENARIOS: Scenario[] = STAGED.filter((s) => smoke.has(s.id));
/** The scenarios on the stage motion:check doesn't play */
export const LAB_SCENARIOS: Scenario[] = [...STAGED.filter((s) => !smoke.has(s.id)), ...LABS];
/** Every scenario the stage can set up */
export const ALL_SCENARIOS: Scenario[] = [...STAGED, ...LABS];

/**
 * Whether a scenario shows one of these surfaces (packages/release src/motion-gating.ts
 * SURFACES): the word in its id or view, or habits in a list for `habit`. A push's affected-only
 * motion:check plays these (MOTION_SURFACES, motion.spec.ts).
 */
export const onSurface = (s: Scenario, words: readonly string[]) =>
  words.some(
    (w) => s.id.includes(w) || !!s.view?.includes(w) || (w === 'habit' && !!s.habitsIn?.length),
  );

export const scenarioById = (id: string | null | undefined) =>
  ALL_SCENARIOS.find((s) => s.id === id) ?? STAGED[0]!;

export interface DemoTask {
  title: string;
  body?: string;
  priority?: number;
  tags?: string[];
  /** A date (YYYY-MM-DD, or today, tomorrow) */
  due?: string;
  /** Due this many days from today (instead of `due`) */
  in?: number;
  /** At this time of day (HH:MM), with `due` or `in` */
  time?: string;
  /** How long, in minutes (a block in the calendar) */
  duration?: number;
  done?: boolean;
  subtasks?: string[];
  /** In checklist mode, with these lines */
  checklist?: { text: string; done?: boolean }[];
  /** A note (no checkbox) */
  note?: boolean;
  /** How many comments it has (by Ana) */
  comments?: number;
  /** Links to these tasks (their titles) at its description’s end (`{{title}}` in `body`: one there) */
  links?: string[];
  /** A deadline this many days from today (negative: missed) */
  deadline?: number;
  /** Repeats (from its start date; `in` or `due` needed) */
  repeat?: 'daily' | 'weekly' | 'monthly';
  /** A reminder (30 min before its start, or the day before its deadline) */
  reminder?: boolean;
  /** This many files attached (names only: the stage keeps no files) */
  files?: number;
  /** Assigned to this member of its list (DemoList `members`) */
  assignee?: string;
}

export interface DemoList {
  name: string;
  /** Shared with these people (first names; `assignee` picks one) */
  members?: string[];
  inbox?: boolean;
  layout?: 'list' | 'board';
  /** An area (it holds the lists that name it in `area`, no tasks) */
  isArea?: boolean;
  /** Goes into this area (by name; a "Personal" area takes the other lists then) */
  area?: string;
  /** An area's or list's icon and colour */
  icon?: string;
  color?: string;
  /** Tasks without a section */
  tasks?: DemoTask[];
  sections?: { name: string; tasks: DemoTask[] }[];
}

const MARKET = `Saturday, 8 to 1, by the river.

- Ask the cheese stall about the aged gouda
- Two loaves of rye from the bakery at the corner
- Flowers for the table, whatever is in season
- Eggs (the farm with the blue van)

Bring the big bag and cash: half the stalls don't take cards. If it rains, the market moves into the hall behind the church, and the bakery isn't there.

Afterwards: coffee at the kiosk, then home before the roads fill up.

Last time the strawberries were gone by ten, so go early. The honey stall is only there every other week.`;

const items = (...titles: string[]): DemoTask[] => titles.map((title) => ({ title }));

/**
 * A stage's `colorful` (once for /dev/colors, kept for checking colours): colours and icons for the demo lists, more tags on their
 * tasks, every colour of the palette among the tags, and coloured habits.
 */
export const COLORFUL = {
  lists: {
    Inbox: { color: null, icon: null },
    Groceries: { color: 'green', icon: 'lucide:shopping-cart' },
    'Launch plan': { color: 'indigo', icon: 'lucide:flag' },
    Board: { color: 'orange', icon: 'lucide:briefcase' },
    Errands: { color: 'pink', icon: 'lucide:car' },
    'Lisbon in December': { color: 'amber', icon: 'lucide:plane' },
    'Busy week': { color: 'indigo', icon: 'lucide:rocket' },
    'Website relaunch': { color: 'purple', icon: 'lucide:palette' },
    Home: { color: 'teal', icon: 'lucide:house' },
    Reading: { color: 'red', icon: 'lucide:book-open' },
  } as Record<string, { color: string | null; icon: string | null }>,
  tags: {
    Butter: ['breakfast'],
    Bananas: ['fruit'],
    Apples: ['fruit', 'organic'],
    'Greek yoghurt': ['breakfast'],
    Spinach: ['organic'],
    'Pasta night': ['dinner'],
    'Sparkling water': ['party'],
    'Sketch the logo': ['design'],
    'Colours and type': ['design'],
    'Landing page': ['web'],
    'Build the sync API': ['backend'],
    'Sign-up flow': ['web', 'ux'],
    'Record a demo': ['video'],
    'Update the screenshots': ['docs', 'design'],
    'Fix the typo': ['bug'],
    'Write the release notes': ['docs'],
    'Review the onboarding': ['ux'],
    'Plan the release': ['planning'],
    'Freeze features': ['planning', 'bug'],
  } as Record<string, string[]>,
  tagColors: {
    breakfast: 'amber',
    fruit: 'hue:100',
    organic: 'green',
    dinner: 'orange',
    party: 'pink',
    design: 'purple',
    web: 'blue',
    backend: 'gray',
    ux: 'teal',
    video: 'pink',
    docs: 'blue',
    bug: 'red',
    planning: 'indigo',
    travel: 'amber',
    booking: 'orange',
    family: 'pink',
    food: 'hue:100',
    health: 'green',
    money: 'teal',
    copy: 'indigo',
    marketing: 'red',
    novel: 'purple',
    essay: 'blue',
    launch: 'indigo',
    finance: 'teal',
    legal: 'gray',
    home: 'green',
    kids: 'pink',
    car: 'orange',
    errand: 'amber',
    research: 'purple',
  } as Record<string, string>,
  habits: ['blue', 'green', 'amber', 'purple'],
};

/** The habits in the stage's Habits view */
export const DEMO_HABITS = ['Read 20 pages', 'Stretch', 'Water the plants', 'No sugar'];

export const DEMO_LISTS: DemoList[] = [
  {
    name: 'Inbox',
    inbox: true,
    tasks: [
      ...items('Call the plumber', 'Renew the passport'),
      {
        title: 'Packing list',
        note: true,
        body: 'Passport, chargers, the blue jacket\nSunscreen and a hat',
      },
      { title: 'Reply to Anna', body: 'About the trip:', links: ['Packing list', 'Bread'] },
      ...items('Book the dentist'),
    ],
  },
  {
    name: 'Groceries',
    tasks: [
      { title: 'Bread', tags: ['breakfast'] },
      ...items('Butter', 'Bananas', 'Apples'),
      { title: 'Oat milk', priority: 2, tags: ['breakfast'] },
      { title: 'Eggs', tags: ['breakfast'] },
      ...items('Greek yoghurt', 'Spinach'),
      { title: 'Pasta night', subtasks: ['Fresh basil', 'Parmesan', 'Tomatoes'] },
      {
        title: 'Weekend market: cheese, rye bread, flowers and eggs from the farm',
        body: MARKET,
      },
      ...items(
        'Rice',
        'Lentils',
        'Olive oil',
        'Garlic',
        'Onions',
        'Lemons',
        'Peanut butter',
        'Dark chocolate',
        'Frozen peas',
        'Oranges',
        'Dish soap',
        'Paper towels',
        'Tea',
        'Coffee beans',
      ),
      { title: 'Sparkling water', due: 'today' },
      { title: 'Honey', done: true, tags: ['breakfast'] },
      { title: 'Cereal', done: true },
    ],
  },
  {
    name: 'Launch plan',
    tasks: items('Pick a name'),
    sections: [
      { name: 'Design', tasks: items('Sketch the logo', 'Colours and type', 'Landing page') },
      {
        name: 'Build',
        tasks: [
          { title: 'Build the sync API', priority: 3, body: 'Pull, push, base_seq check.' },
          ...items('Sign-up flow', 'Settings page', 'Error reporting'),
        ],
      },
      {
        name: 'Ship',
        tasks: items(
          'Beta invites',
          'Announcement post',
          'Watch the logs',
          'Status page',
          'Press kit',
          'Changelog entry',
          'Support macros',
        ),
      },
      // (A long list, so the labs can scroll it: the outline sticks, the edge shows.)
      {
        name: 'After launch',
        tasks: items(
          'Collect feedback',
          'Fix the top three bugs',
          'Pricing page',
          'Usage dashboard',
          'Referral invites',
          'Write the retro',
          'Plan v2',
        ),
      },
    ],
  },
  {
    name: 'Board',
    layout: 'board',
    sections: [
      { name: 'To do', tasks: items('Record a demo', 'Update the screenshots', 'Fix the typo') },
      {
        name: 'Doing',
        tasks: [
          { title: 'Write the release notes', body: 'What changed, what to try first.' },
          ...items('Review the onboarding'),
        ],
      },
      {
        name: 'Done',
        tasks: [
          // Taller open than its column closed: the column's scroller shrinks under it as it
          // closes (1uUcIOju).
          {
            title: 'Collect the launch notes',
            body: Array.from(
              { length: 12 },
              (_, i) => `Checked with the printer on 2026-10-22 at 12:27: batch ${i}`,
            ).join('\n\n'),
          },
          ...items('Plan the release', 'Freeze features'),
        ],
      },
    ],
  },
  {
    // (One open task: checked off, only completed ones are left, and the empty state shows.)
    name: 'Errands',
    tasks: [
      ...items('Post the letter'),
      { title: 'Water the plants', done: true },
      { title: 'Pick up the parcel', done: true },
    ],
  },
];

const MOVE = `Before the move:

- Book the van for Saturday, 8 o'clock
- Boxes from the shop at the corner (they keep them for us)
- Ask Ana and Ben to help, pizza afterwards

The keys go back on Monday. Take photos of every room before we hand them over, especially the floor in the bedroom.`;

/** Long, like a busy list's (calls, links, findings), for the path-long scenarios */
const CLAIMS = Array.from(
  { length: 8 },
  (_, i) =>
    `Called the builder on 2026-10-22 at 12:27 about the quote: no answer yet; left a message, will try again ${i}`,
).join('\n\n');

const FINDING = `Seen 2026-10-19 while painting the hallway, in the bedroom too: the wall by the window that 'the damp check last spring' said was dry is wet again. The meter reads 136 from the first try. Likely since the gutter came loose ('Storm on the 12th': the rain runs down the wall at once, behind the drainpipe). The reading may just need taking again on a dry day, a week or so after the last rain, instead of right after it.

**Before fixing:** check the gutter first (look from the ladder, or ask the neighbour). If it's fine, write down what you checked and tick the task off instead of calling the builder.`;

export const PATH_LISTS: DemoList[] = [
  {
    name: 'Titles',
    tasks: [
      { title: TITLES.one },
      { title: TITLES.two, body: 'Ticket 4471, paid already.' },
      { title: TITLES.cut, body: MOVE },
      ...items('Water the ferns', 'Return the library books'),
      { title: `Note: ${TITLES.cut}`, note: true, body: MOVE },
      { title: TITLES.huge },
      ...items('Renew the parking permit', 'Send the photos to Ben', 'Buy a doormat'),
      { title: 'Plan the house warming', subtasks: [TITLES.cut.replace('Ask', 'Then ask')] },
      ...items('Cancel the internet contract', 'New address at the bank', 'Forward the mail'),
    ],
  },
  {
    name: 'Renovation',
    sections: [
      {
        name: 'Backlog',
        tasks: items(
          'Bathroom: the extractor fan rattles when it’s on',
          'Garden: move the raised beds to the sunnier corner',
          'Order around 100 tiles for the hallway floor',
        ),
      },
      {
        name: 'Todo',
        tasks: [
          {
            title:
              'Boiler service moved when the engineer called back right after we had left for work, the new date is not confirmed',
            body: FINDING,
          },
          {
            title: `Damp patch by the window: the wall reads 136 on the meter (dry is below 68, says the builder) ${FINDING}`,
            body: FINDING,
          },
          {
            title:
              'Storage: how to reduce the number of boxes in the attic and find things up there more easily?',
            note: true,
            body: CLAIMS,
            comments: 13,
          },
          {
            title:
              'Window seals: the living room draughts in 26 to 102 places (also the new frames) Seen 2026-10-19 while airing it',
            body: FINDING,
          },
        ],
      },
      {
        name: 'Doing',
        tasks: [{ title: 'Repaint the garden gate and the fence by it', comments: 2 }],
      },
      {
        name: 'Review',
        tasks: [
          ...items(
            'Curtains: measure the bedroom windows and order two pairs',
            'Paint samples: A next to two toned-down versions',
            'New door handles, a key safe by the garden shed door',
            'Lights: swap the old bulbs for LEDs in every room, one at a time',
            'Sand the floor without moving the whole room',
            'More quotes for the roof: two local firms, the one Ana used, a big one',
          ),
          {
            title:
              'Plan (with a sketch): the living room - how to fit a sofa, a desk and then the bookshelf in a calm, simple layout?',
            body: CLAIMS,
          },
          ...items(
            'Locks: change the front door lock and make a new spare key',
            'Remove the old shelf; fill the holes and paint over',
            'The rubble from the drive goes into the skip',
          ),
        ],
      },
    ],
  },
];

/** A scenario's task by its title: the start of it is enough ("Weekend market") */
export const matchesTitle = (title: string, wanted: string) =>
  title === wanted || title.startsWith(wanted);
