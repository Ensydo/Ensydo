import { PersistedState } from 'runed';
import type { Animations, Density, ListAlign, ListWidth, TextSize } from './appearance';
import type { ViewConfig } from './arrange';
import type { HabitsView } from './habits';
import type { RoutinesDays } from './routines-days';
import type { RoutinesGroupBy } from './routine-groups';
import type { RoutineKind } from '@ensydo/kernel';
import { COLUMN_WIDTH, fromOldColumnWidth } from './board-column-width';
import { fromRailWidth } from './sidebar-width';

/**
 * Display preferences, per device like the theme (see docs/decisions.md). Preferences about the
 * person rather than the screen are synced: `app.synced`.
 */
/** The sidebar's width saved beside the old rail, as the whole sidebar's (or null) */
function savedRailWidth(): number | null {
  try {
    return fromRailWidth(globalThis.localStorage?.getItem('ensydo:sidebar-width') ?? null);
  } catch {
    return null;
  }
}

/** A board column width dragged before the default changed, or the default (uJsQR8ci) */
function savedColumnWidth(): number {
  try {
    return fromOldColumnWidth(
      globalThis.localStorage?.getItem('ensydo:board-column-width') ?? null,
    );
  } catch {
    return COLUMN_WIDTH;
  }
}

export const prefs = {
  /** Desktop: the sidebar is out (Ctrl/⌘+\\ or the fold button at its foot) */
  sidebarOpen: new PersistedState('ensydo:sidebar-open', true),
  /** Desktop: the sidebar is out in the calendar (its mini month and what shows), apart from the others */
  calendarSidebar: new PersistedState('ensydo:calendar-sidebar', true),
  /**
   * Desktop: the sidebar's width in pixels once its edge was dragged (lib/sidebar-width.ts). Its
   * own key since the rail went into it: one dragged before comes over, the rail's
   * width more.
   */
  sidebarWidth: new PersistedState<number | null>('ensydo:sidebar-w', savedRailWidth()),
  /**
   * Desktop: where a task opens in the calendar: a floating card next to it, or the side panel
   * (its enlarge and minimize buttons switch)
   */
  calendarDetails: new PersistedState<'card' | 'panel'>('ensydo:calendar-details', 'card'),
  /** Desktop: To schedule's width in pixels (its left edge drags) */
  calendarPlanWidth: new PersistedState('ensydo:calendar-plan-width', 288),
  /** Spacing of task rows and the size of all text (app.html applies them early) */
  density: new PersistedState<Density>('ensydo:density', 'normal'),
  textSize: new PersistedState<TextSize>('ensydo:text-size', 'normal'),
  /**
   * Desktop: how wide the views that aren't lists (Today, Upcoming, a tag, a saved filter) run,
   * by their kind (View options › Width; a list's is in its look, `ensydo:list-looks`); Normal
   * when unset. `LIST_WIDTHS` in appearance.ts (gjwzs0xU)
   */
  viewWidths: new PersistedState<Record<string, ListWidth>>('ensydo:view-widths', {}),
  /** Desktop: where those views' column sits, by their kind, as `viewWidths` (Centred when unset) */
  viewAligns: new PersistedState<Record<string, ListAlign>>('ensydo:view-aligns', {}),
  /**
   * This device's defaults for lists (View options › Use for new lists, l5egLrdw): a list whose
   * view wasn't chosen (here or in its record) follows them; the app's own when unset
   */
  listDefaults: new PersistedState<{ view?: ViewConfig; width?: ListWidth; align?: ListAlign }>(
    'ensydo:list-defaults',
    {},
  ),
  /**
   * Desktop: where a board card's details open: in its column (wider than it, over the ones
   * beside it), a floating card next to it (the default since ASjd9HR9; the side panel was,
   * kRmk1IQE), or the side panel (a device that picked one keeps it)
   */
  boardDetails: new PersistedState<'column' | 'card' | 'panel'>('ensydo:board-details', 'card'),
  /** Desktop, outside boards: a task opens in place in the list, or in the side panel */
  taskDetails: new PersistedState<'inline' | 'panel'>('ensydo:task-details', 'inline'),
  /** Phones, outside boards: a task opens in place in the list, or in a bottom sheet */
  phoneDetails: new PersistedState<'inline' | 'sheet'>('ensydo:phone-details', 'inline'),
  /**
   * A board column's width in pixels (the same for all columns). Its own key since the default
   * went to 320 (uJsQR8ci): a width dragged before comes over.
   */
  boardColumnWidth: new PersistedState('ensydo:board-column-w', savedColumnWidth()),
  /** A board's floating card's width in pixels (Desktop, board details "Floating card") */
  boardCardWidth: new PersistedState('ensydo:board-card-width', 320),
  /** …and its height once its top or bottom edge was dragged (null: as high as what it holds) */
  boardCardHeight: new PersistedState<number | null>('ensydo:board-card-height', null),
  /**
   * The details card's width in pixels once resized; until then a third of the list pane (the
   * islands: the free room beside the list, 400 to 500 px, lib/islands.ts placeLayout)
   */
  detailWidth: new PersistedState<number | null>('ensydo:detail-card-width', null),
  /** A notebook's column of notes, as dragged (null: the usual width) */
  notebookWidth: new PersistedState<number | null>('ensydo:notebook-w', null),
  /** Animations as the system asks, or off on this device (appearance.ts `applyMotion`) */
  animations: new PersistedState<Animations>('ensydo:animations', 'system'),
  /** Debug: all animations this much slower (1: normal); see animation-speed.ts */
  animationSpeed: new PersistedState<string>('ensydo:animation-speed', '1'),
  /** Settings → Developer is shown (unlocked by tapping the version five times) */
  devSettings: new PersistedState('ensydo:dev-settings', false),
  /**
   * Developer: development diagnostics (report.ts `reportDev`) go to the server's log; only while
   * Developer is shown
   */
  devDiagnostics: new PersistedState('ensydo:dev-diagnostics', true),
  /** Developer: work that can wait waits for animations (calm.ts); off only to compare */
  calm: new PersistedState('ensydo:calm', true),
  /** How the Habits page shows the habits on desktop (HABITS_VIEWS.desktop): Table at first */
  habitsView: new PersistedState<HabitsView>('ensydo:habits-view', 'table'),
  /** … and on phones, apart from the desktop's (HABITS_VIEWS.phone) */
  habitsViewPhone: new PersistedState<HabitsView>('ensydo:habits-view-phone', 'table'),
  /** Routines: their descriptions on the cards and table rows (the View options; PPEBEJPI) */
  routinesDescriptions: new PersistedState<boolean>('ensydo:routines-descriptions', false),
  /** Routines: the table's days, 'auto' as many as fit, more than fit scroll sideways */
  routinesDays: new PersistedState<RoutinesDays>('ensydo:routines-days', 'auto'),
  /** Routines: grouped by the user's categories (Shared with me apart) or by list (View options) */
  routinesGroupBy: new PersistedState<RoutinesGroupBy>('ensydo:routines-group-by', 'category'),
  /** Routines: the kinds the page leaves out (the sidebar's Do, Avoid, Chore switches) */
  habitKindsHidden: new PersistedState<RoutineKind[]>('ensydo:habit-kinds-hidden', []),
  /** Routines: the soloed sidebar rows (`mine`, `list:<id>`, `kind:<kind>`), a mixer's S */
  habitsSolo: new PersistedState<string[]>('ensydo:habits-solo', []),
  /** Routines: only the ones that matter today (the sidebar's Relevant today) */
  habitsTodayOnly: new PersistedState<boolean>('ensydo:habits-today-only', false),
  /** Habit categories folded on the Habits page (their IDs) */
  habitCategoriesFolded: new PersistedState<string[]>('ensydo:habit-categories-folded', []),
  /** The Reminders tool shows only these kinds (none chosen: all) */
  remindersKinds: new PersistedState<('task' | 'repeat' | 'habit')[]>('ensydo:reminders-kinds', []),
};
