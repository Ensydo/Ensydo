import { getContext, setContext, untrack } from 'svelte';
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { setFlipContext } from '#lib/flip.js';
import { setViewKey } from '#lib/motion.svelte.js';
import { provideTaskLinks } from '#lib/task-links.svelte.js';
import { AddBar } from './add-bar.svelte.js';
import { TaskActions } from './actions.svelte.js';
import { BatchActions } from './batch.svelte.js';
import { BoardUi } from './board.svelte.js';
import { Calendars } from './calendars.svelte.js';
import { LocalData } from './data.svelte.js';
import { HabitUi } from './habits.svelte.js';
import { Drag } from './drag.svelte.js';
import { Drafts } from './drafts.svelte.js';
import { TaskFilter } from './filter.svelte.js';
import { ListActions } from './list-actions.svelte.js';
import { ViewModel } from './model.svelte.js';
import { Navigation } from './navigation.svelte.js';
import { Reminders } from './reminders.svelte.js';
import { Selection } from './selection.svelte.js';
import { Shell } from './shell.svelte.js';

/**
 * Everything the main screen shows and does, split by job: the local data, which view is shown,
 * what it contains, the selection, the layout, and the actions on tasks, lists and boards.
 * Create it once, in MainApp's script; the parts read each other through it.
 */
export class Workspace {
  readonly data = new LocalData();
  readonly shell = new Shell(this);
  readonly nav = new Navigation(this);
  readonly model = new ViewModel(this);
  readonly sel = new Selection(this);
  readonly act = new TaskActions(this);
  readonly lists = new ListActions(this);
  readonly board = new BoardUi(this);
  readonly drag = new Drag(this);
  readonly batch = new BatchActions(this);
  readonly addBar = new AddBar(this);
  readonly calendars = new Calendars(this);
  readonly filter = new TaskFilter(this);
  readonly reminders = new Reminders(this);
  readonly habits = new HabitUi(this);
  readonly drafts = new Drafts(this);

  /** A task's card open in place (FloatTaskCard), or a new task's in place */
  get cardOpen(): boolean {
    // (One enlarged into the side panel isn't: it stays as a click beside it goes, as a task's.)
    return (
      (this.shell.floatCard && !!this.sel.selectedId) ||
      (!!this.addBar.newCard && !this.addBar.newCard.expanded)
    );
  }

  constructor() {
    // Effects start after every part exists: they read each other.
    for (const part of [
      this.shell,
      this.nav,
      this.sel,
      this.drag,
      this.calendars,
      this.filter,
      this.reminders,
      this.habits,
      this.drafts,
      this.addBar,
    ])
      part.init();
    // Views of long-completed tasks read them in first (cold, not read at start: data.svelte.ts).
    $effect(() => {
      const { current, savedFilter } = this.nav;
      const wanted =
        current === 'completed' ||
        current === 'wontdo' ||
        current === 'trash' ||
        current === 'archive' ||
        (!!savedFilter && (savedFilter.rules.status ?? 'open') !== 'open');
      if (wanted && this.data.loaded && !this.data.coldAll)
        untrack(() => void this.data.loadCold('', 'done-view'));
    });
    // Rows glide to a new place within the view shown; not across views, nor while dragging.
    const view = () => `${this.nav.current}|${this.nav.look?.layout ?? ''}`;
    // (FLIP also waits until a drag's new order is saved: the rows are there already.)
    const { drag } = this;
    setViewKey(view, () => drag.dragging);
    setFlipContext(() => (drag.dragging || drag.dragIds || drag.columnIds ? null : view()));
    // Links to tasks in titles and descriptions: their titles, and opened here (task-links).
    $effect(() =>
      provideTaskLinks({
        find: (code) => {
          const { links, tasks } = this.data.view;
          const id = links.task(code);
          return id ? tasks.get(id) : undefined;
        },
        open: (task, outside) =>
          outside ? this.nav.openFromOutside(task) : this.nav.followLink(task),
        go: (path, outside) =>
          outside
            ? this.nav.goFromOutside(path)
            : void goto(resolve('/[...path]', { path: path.slice(1) })),
        version: () => this.data.view,
      }),
    );
  }
}

const KEY = Symbol('workspace');

export const provideWorkspace = (): Workspace => setContext(KEY, new Workspace());
export const getWorkspace = (): Workspace => getContext<Workspace>(KEY);
