/* eslint-disable svelte/prefer-svelte-reactivity -- Maps, Sets and Dates here are built fresh and never mutated. */
import {
  type Due,
  eveningCleared,
  type ItemValues,
  MAX_TAGS,
  type RepeatRule,
  trashTree,
  updateItem,
  updateItems,
  withDefaultReminder,
} from '@ensydo/kernel';
import { app } from '#lib/app.svelte.js';
import { m } from '#lib/i18n.js';
import { tagKey, withTag, type Task } from '#lib/tasks.js';
import { markLeaving, markMoving, markRegrouping, QUICK_MARK_MS } from '#lib/motion.svelte.js';
import { feedback } from '#lib/feedback.svelte.js';
import { undoable } from '#lib/undo.js';
import { restore, type Place } from './actions.svelte.js';
import { putBack, undoItems } from './put-back.js';
import type { Workspace } from './workspace.svelte.js';

/** What the batch bar does to the tasks selected. */
export class BatchActions {
  readonly #ws!: Workspace;

  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  get #edit() {
    return this.#ws.data.edit;
  }
  get #engine() {
    return this.#ws.data.engine;
  }

  /**
   * Changes every selected task (`changes`) in one write, shown at once, with one Undo that puts
   * back what they had (`back`): given back too, for the date menu's Cancel.
   */
  async #run(
    message: string,
    changes: (t: Task) => Partial<ItemValues>,
    back: (t: Task) => Partial<ItemValues>,
    tasks = this.#ws.sel.pickedTasks,
  ) {
    const { data } = this.#ws;
    await data.updateItems(tasks.map((t) => ({ id: t.id, changes: changes(t) })));
    const undo = await putBack(
      this.#engine(),
      tasks.map((t) => ({ id: t.id, changes: back(t) })),
    );
    const shown = undoable(message, () => undoItems(data, undo));
    // (Its button goes with it: used later, it would bring back what was cancelled.)
    return () => {
      feedback.dismiss(shown);
      return undoItems(data, undo);
    };
  }

  /**
   * The same for their dates. Not a note's: it shows none, but keeps those it had as a task for
   * when it's one again, and neither the change nor its Undo would know them.
   */
  async #runDates(
    message: string,
    changes: (t: Task) => Partial<ItemValues>,
    back: (t: Task) => Partial<ItemValues>,
  ) {
    const tasks = this.#ws.sel.pickedTasks.filter((t) => t.kind !== 'note');
    return tasks.length ? this.#run(message, changes, back, tasks) : async () => {};
  }

  /** Those of `tasks` no other one of them is above (the rest go along with those) */
  #roots(tasks: Task[]): Task[] {
    const ids = new Set(tasks.map((t) => t.id));
    const all = this.#ws.data.view.tasks;
    return tasks.filter((t) => {
      const seen = new Set<string>();
      for (let up = t.parent; up && !seen.has(up); up = all.get(up)?.parent ?? null) {
        if (ids.has(up)) return false;
        seen.add(up);
      }
      return true;
    });
  }

  /**
   * Those of `tasks` that turn into `kind`: open ones of the other kind (notes in a notebook stay
   * notes: 1Gbh2nbZ).
   */
  convertible(tasks: Task[], kind: 'task' | 'note'): Task[] {
    return tasks.filter(
      (t) =>
        t.kind !== kind &&
        !t.completedAt &&
        !(kind === 'task' && this.#ws.nav.isNotebook(t.listId)),
    );
  }

  /** The bar's handlers, spread onto it. */
  readonly actions = {
    onclear: () => this.#ws.sel.picked.clear(),
    ondone: () => {
      const { picked, pickedTasks } = this.#ws.sel;
      const tasks = pickedTasks;
      picked.clear();
      void this.#ws.act.completeAll(tasks);
    },
    /** Closes the open tasks as "Won't do" (a repeating one: this occurrence), one Undo. */
    onwontdo: () => {
      const { picked, pickedTasks } = this.#ws.sel;
      const tasks = pickedTasks.filter((t) => t.kind === 'task' && !t.cancelled);
      picked.clear();
      void this.#ws.act.wontDoAll(tasks);
    },
    /** Duplicates them, each below itself; a subtask whose parent is picked goes along with it. */
    onduplicate: () => {
      void this.#ws.act.duplicateAll(this.#roots(this.#ws.sel.pickedTasks));
    },
    /** The subtasks among them become tasks of their own. */
    onunnest: () => {
      void this.#ws.act.unnestAll(this.#ws.sel.pickedTasks.filter((t) => t.parent));
    },
    onpin: () => {
      const { pickedTasks } = this.#ws.sel;
      const unpin = pickedTasks.every((t) => t.pinnedAt);
      const at = new Date().toISOString();
      void this.#run(
        unpin ? m.unpin_task() : m.pin_task(),
        () => ({ pinnedAt: unpin ? null : at }),
        (t) => ({ pinnedAt: t.pinnedAt }),
      );
    },
    onpriority: (priority: number) => {
      void this.#run(
        m.priority(),
        () => ({ priority }),
        (t) => ({ priority: t.priority }),
      );
    },
    ondue: (c: {
      start?: Due | null;
      reminders?: number[];
      repeat?: RepeatRule | null;
      someday?: boolean;
      evening?: boolean;
    }) =>
      this.#runDates(
        m.batch_date(),
        (t) =>
          withDefaultReminder(
            t,
            {
              ...c,
              // A date picked here keeps each task's own time unless one was chosen.
              ...(c.start
                ? { start: { ...c.start, time: c.start.time ?? t.start?.time ?? null } }
                : {}),
              ...(c.start !== undefined ? { snoozedUntil: null } : {}),
              ...eveningCleared(t, c),
            },
            app.synced.defaultReminder.current,
          ),
        (t) => ({
          start: t.start,
          reminders: t.reminders,
          repeat: t.repeat,
          someday: t.someday,
          evening: t.evening,
        }),
      ),
    ondeadline: (c: { date?: Due | null; reminders?: number[] }) =>
      this.#runDates(
        m.deadline(),
        (t) => ({
          ...(c.date !== undefined
            ? { deadline: c.date && { ...c.date, time: c.date.time ?? t.deadline?.time ?? null } }
            : {}),
          ...(c.reminders !== undefined ? { deadlineReminders: c.reminders } : {}),
        }),
        (t) => ({ deadline: t.deadline, deadlineReminders: t.deadlineReminders }),
      ),
    /** When's Clear: no start, reminders, repeat or deadline left, one Undo for all (GpdwexsS) */
    oncleardates: () => {
      // Nothing to take away: no write, no Undo for nothing
      const dated = (t: Task) =>
        t.start || t.someday || t.repeat || t.deadline || t.reminders.length;
      if (!this.#ws.sel.pickedTasks.some(dated)) return;
      void this.#runDates(
        m.remove_dates(),
        () => ({
          start: null,
          reminders: [],
          repeat: null,
          someday: false,
          evening: false,
          snoozedUntil: null,
          deadline: null,
          deadlineReminders: [],
        }),
        (t) => ({
          start: t.start,
          reminders: t.reminders,
          repeat: t.repeat,
          someday: t.someday,
          evening: t.evening,
          deadline: t.deadline,
          deadlineReminders: t.deadlineReminders,
        }),
      );
    },
    onassign: (assignee: string | null) => {
      void this.#run(
        assignee ? m.assign() : m.unassign(),
        () => ({ assignee }),
        (t) => ({ assignee: t.assignee }),
      );
    },
    /** Adds a tag to the selected tasks that don't have it (and room for it), or removes it from all. */
    ontag: (name: string, add = true) => {
      const key = tagKey(name);
      void this.#run(
        name,
        (t) => ({
          tags: add
            ? t.tags.length < MAX_TAGS
              ? withTag(t.tags, name)
              : t.tags
            : t.tags.filter((x) => tagKey(x) !== key),
        }),
        (t) => ({ tags: t.tags }),
      );
    },
    /** Tasks into notes or back (open ones only, like a task's own menu); the rest stay as they are. */
    onkind: async (kind: 'task' | 'note') => {
      const { data } = this.#ws;
      const tasks = this.convertible(this.#ws.sel.pickedTasks, kind);
      if (!tasks.length) return;
      await data.updateItems(tasks.map((t) => ({ id: t.id, changes: { kind } })));
      const back = await putBack(
        this.#engine(),
        tasks.map((t) => ({ id: t.id, changes: { kind: t.kind } })),
      );
      undoable(
        (kind === 'note' ? m.toast_batch_to_notes : m.toast_batch_to_tasks)({
          count: tasks.length,
        }),
        () => undoItems(data, back),
      );
    },
    onmove: async (listId: string, section: string | null = null) => {
      const { picked, pickedTasks } = this.#ws.sel;
      const engine = this.#engine;
      const tasks = pickedTasks.filter((t) => t.listId !== listId || t.section !== section);
      picked.clear();
      // Subtasks go along with their parent, to another list theirs too.
      const along = new Set(
        tasks
          .filter((t) => t.listId !== listId)
          .flatMap((t) => this.#ws.act.descendants(t.id).map((d) => d.id)),
      );
      const roots = tasks.filter((t) => !along.has(t.id) && !tasks.some((p) => p.id === t.parent));
      // (Marked before they show there: at once.)
      for (const t of roots)
        if (t.listId === listId) markRegrouping(t.id);
        else
          for (const d of [t, ...this.#ws.act.descendants(t.id)]) markMoving(d.id, QUICK_MARK_MS);
      // Shown where they go at once (another list's copies come with the read-back).
      const shows = roots.flatMap((t) =>
        t.listId === listId
          ? this.#ws.data.shownAlong([{ id: t.id, changes: { section } }])
          : [t, ...this.#ws.act.descendants(t.id)].map((d) => ({
              id: d.id,
              fields: d.id === t.id ? { section, parent: null } : { section: null },
              spaceId: listId,
            })),
      );
      // Undo puts back the subtasks that go along, only those (TaskActions.sectionsBack).
      const backs = roots
        .filter((t) => t.listId === listId)
        .map((t) => this.#ws.act.sectionsBackUpdates(t, section));
      // Where the ones from another list were, by their copies' IDs, for Undo
      const was = new Map<string, Place>();
      // Where each one is now (moving to another list makes a copy).
      const moved = await this.#edit(
        async () => {
          const now: { from: (typeof roots)[number]; id: string }[] = [];
          for (const t of roots) {
            // Within its list, only the section changes.
            if (t.listId === listId) {
              await updateItem(engine(), t.id, { section });
            } else {
              const copy = await this.#ws.act.moveTree(t.id, listId, null, (_, to, place) => {
                // (One that went along with another already, unknown to the screen: from there.)
                if (place && !was.has(to)) was.set(to, place);
              });
              await updateItem(engine(), copy, { section });
              now.push({ from: t, id: copy });
              continue;
            }
            now.push({ from: t, id: t.id });
          }
          return now;
        },
        { shows },
      );
      if (!moved?.length) return;
      // All within their list: named (and shown) by the section.
      const inSection = roots.every((t) => t.listId === listId)
        ? this.#ws.act.sectionName(listId, section)
        : undefined;
      undoable(
        m.toast_batch_moved({
          count: roots.length,
          list: inSection ?? this.#ws.model.listNames.get(listId) ?? m.toast_another_list(),
        }),
        () =>
          this.#edit(async () => {
            const looks = (id: string) =>
              this.#ws.data.view.lists.some((l) => l.id === id && l.lookOnly);
            // Only to look at since: those stay, the others still go back. (All of them: said.)
            const back = moved.filter(
              ({ id }) => !looks(listId) && !looks(was.get(id)?.listId ?? ''),
            );
            for (const { from, id } of back.length ? back : moved) {
              if (from.listId === listId) {
                markRegrouping(id);
                continue;
              }
              // A list the user isn't in any more: that one stays, the others still go back.
              const list = was.get(id)?.listId;
              if (list && (await engine().storage.get(list))) await this.#ws.act.moveBack(id, was);
            }
            const within = backs.flatMap((back) => back());
            if (within.length) await updateItems(engine(), within, { along: false });
          }),
        {
          short: roots.length === 1 ? m.undo_moved() : m.undo_n_moved({ count: roots.length }),
          to: {
            listId,
            taskId: moved[0]?.id,
            others: moved.slice(1).map((x) => x.id),
            section: inSection,
          },
        },
      );
    },
    ondelete: async () => {
      const { picked, pickedTasks } = this.#ws.sel;
      const engine = this.#engine;
      const all = [
        ...new Map(
          pickedTasks.flatMap((t) => [t, ...this.#ws.act.descendants(t.id)]).map((t) => [t.id, t]),
        ).values(),
      ];
      picked.clear();
      for (const t of all) markLeaving(t.id);
      await this.#edit(async () => {
        for (const t of pickedTasks) await trashTree(engine(), t.id);
      });
      undoable(m.toast_batch_trashed({ count: all.length }), () => restore(this.#ws.data, all), {
        short: m.undo_n_trashed({ count: all.length }),
      });
    },
  };
}
