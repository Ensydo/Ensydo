import { m } from '#lib/i18n.js';
import { app } from '#lib/app.svelte.js';
import { afterClose } from '#lib/back.svelte.js';
import { addDays, deadlineLabel, dueLabel } from '#lib/dates.js';
import { formatDateTime } from '#lib/format.svelte.js';
import { shareUrl } from '#lib/routes.js';
import { addTaskToCalendar, type MenuDay, type TaskMenuModel } from '#lib/task-menu-model.js';
import { mentionedIn, mentionsEntry } from '#lib/mentioned-in.svelte.js';
import type { DetailProps } from './props.js';
import type { DetailState } from './state.svelte.js';
import type { EditBuffer } from './edit-buffer.svelte.js';
import type { ChecklistMode } from './checklist.svelte.js';
import { askFlag } from '#lib/dev-flags.svelte.js';

/**
 * The open task's ⋯ menu (TaskMenuBody, xwLID0Cr): the same menu as its row's, from what the
 * details can do. On phones (`sheet`) what opens another sheet waits until the menu's has gone.
 */
export function detailMenu(
  p: DetailProps,
  d: DetailState,
  edit: EditBuffer,
  checklist: ChecklistMode,
  sheet: boolean,
): TaskMenuModel {
  const task = p.task;
  const note = d.note;
  const today = d.ws.nav.today;
  const open = !task.completedAt;
  const late =
    open &&
    ((!!task.start && task.start.date < today) || (!!task.deadline && task.deadline.date <= today));
  /** Opens something over the details: on phones once the menu's sheet is gone */
  const then = (f: () => void) => () => (sheet ? void afterClose(f) : f());
  const change = (c: Parameters<DetailProps['onchange']>[1]) => {
    edit.flush();
    p.onchange(task.id, c);
  };
  const day: MenuDay | null =
    task.start?.date === today
      ? task.evening
        ? 'evening'
        : 'today'
      : task.start?.date === addDays(today, 1) && !task.evening
        ? 'tomorrow'
        : null;
  const sections = d.ws.data.view.lists.find((l) => l.id === task.listId)?.sections ?? [];
  return {
    note,
    header: task.completedAt
      ? (task.cancelled ? m.wontdo_at : m.completed_at)({
          when: formatDateTime(new Date(task.completedAt)),
        })
      : undefined,
    add: {
      subtask: p.onaddsubtask && !note && !p.draft ? () => void d.startSubtask() : undefined,
      checklist: !note
        ? { on: task.checklistMode, toggle: () => void checklist.toggleChecklist() }
        : undefined,
      tag: sheet ? () => (d.phoneOver = 'tags') : () => (d.tagsOpen = true),
      tagOver: sheet,
      comment: !p.draft ? () => void d.comments?.start() : undefined,
      // (Files only: Drawing is the tile beside it.)
      attach: app.me?.files ? () => d.pickFiles(false) : undefined,
      draw: app.me?.files ? then(d.draw) : undefined,
    },
    when: {
      day,
      label: task.start ? dueLabel(task.start, today) : task.someday ? m.view_someday() : null,
      tone: late ? 'late' : open && task.start?.date === today ? 'now' : null,
      set: (dd) =>
        change({
          start: {
            date: dd === 'tomorrow' ? addDays(today, 1) : today,
            time: task.start?.time ?? null,
          },
          evening: dd === 'evening',
          someday: false,
          snoozedUntil: null,
        }),
      custom: then(() => d.openFooterDate('due')),
    },
    priority: { value: task.priority, set: (priority) => change({ priority }) },
    deadline: {
      label: task.deadline ? deadlineLabel(task.deadline, today) : null,
      open: then(() => d.openFooterDate('deadline')),
    },
    assignee:
      d.members.length > 1 && !note
        ? {
            members: d.members,
            value: task.assignee ?? null,
            set: (assignee) => change({ assignee }),
          }
        : undefined,
    done: !p.draft
      ? { done: !open, cancelled: task.cancelled, toggle: () => p.ontoggle(open) }
      : undefined,
    pin:
      p.onpin && open && !p.draft
        ? { pinned: !!task.pinnedAt, toggle: () => p.onpin!() }
        : undefined,
    move: {
      lists: p.lists,
      listId: task.listId,
      section: d.taskSection?.id ?? null,
      pick: (listId, section) => {
        edit.flush();
        if (p.draft && listId === task.listId) p.onchange(task.id, { section });
        else if (sheet) void afterClose(() => p.onmove(listId, section));
        else p.onmove(listId, section);
      },
    },
    link: !p.draft ? shareUrl(d.ws.data.view.links, task.listId, task.id) : undefined,
    duplicate: !p.draft
      ? () => {
          edit.flush();
          void d.ws.act.duplicate(task);
        }
      : undefined,
    addToCalendar:
      task.start && !p.draft
        ? () => {
            edit.flush();
            void addTaskToCalendar(p.task, d.ws.shell.phone);
          }
        : undefined,
    follow:
      d.members.length > 1 && !p.draft ? { on: d.following, toggle: d.toggleFollow } : undefined,
    activity: d.events.length
      ? { count: d.events.length, open: then(() => (d.activityOpen = true)) }
      : undefined,
    mentions: p.draft
      ? undefined
      : mentionsEntry(
          d.ws.data.view.links,
          task,
          then(() => void (mentionedIn.task = task.id)),
        ),
    wontdo:
      !p.draft && !note && !task.cancelled
        ? () => {
            edit.flush();
            void d.ws.act.wontDo(task);
          }
        : undefined,
    // Suggest steps (a9p7Ewvq; Ask's flag): drafts under its subtasks
    steps:
      askFlag.on() && open && !note && !p.draft && p.onaddsubtask
        ? () => {
            edit.flush();
            // As it is now, with the title or description just typed
            void import('#lib/ai/steps.svelte.js').then((x) =>
              x.suggestSteps(d.ws, d.ws.data.view.tasks.get(task.id) ?? task),
            );
          }
        : undefined,
    skip: d.canSkip ? p.onskip : undefined,
    // (A note in a notebook stays one: 1Gbh2nbZ.)
    convert:
      open && !(note && d.ws.nav.isNotebook(task.listId))
        ? () => change({ kind: note ? 'task' : 'note' })
        : undefined,
    sections:
      sections.length && !task.parent && !p.draft
        ? {
            list: sections,
            current: d.taskSection?.id ?? null,
            pick: (section) => change({ section }),
          }
        : undefined,
    unnest:
      p.parentTask && !p.draft
        ? () => {
            edit.flush();
            void d.ws.act.unnest(task);
          }
        : undefined,
    remove: {
      label: note ? m.delete_note() : m.delete_task(),
      run: sheet ? () => void afterClose(p.ondelete) : p.ondelete,
    },
  };
}
