<script lang="ts">
  import { untrack } from 'svelte';
  import { shareUrl } from '#lib/routes.js';
  import { m } from '#lib/i18n.js';
  import Check from '@lucide/svelte/icons/check';
  import CircleSlash from '@lucide/svelte/icons/circle-slash';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import type { Due } from '@ensydo/kernel';
  import type { Task } from '#lib/tasks.js';
  import { addDays, deadlineLabel, dueLabel } from '#lib/dates.js';
  import { taskMenu, type OpenTaskMenu } from '#lib/task-menu.svelte.js';
  import { addTaskToCalendar, type MenuDay, type TaskMenuModel } from '#lib/task-menu-model.js';
  import { MenuSheet, menuParts, type MenuKind } from './menu-sheet/index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { mentionedIn, mentionsEntry } from '#lib/mentioned-in.svelte.js';
  import { rowMeta, type RowMetaPart } from '#lib/row-meta.svelte.js';
  import { app } from '#lib/app.svelte.js';
  import DueEditor from './DueEditor.svelte';
  import { afterClose } from '#lib/back.svelte.js';
  import type { TaskKey } from '#lib/task-keys.js';
  import TaskMenuBody from './TaskMenuBody.svelte';
  import { askFlag } from '#lib/dev-flags.svelte.js';

  const ws = getWorkspace();

  /**
   * A task's right-click menu (long press on touch): the common actions without opening it. One
   * for all rows, at the pointer (lib/task-menu.svelte.ts); it keeps showing the task it opened
   * for while it closes. Phones (a long press on the checkbox): the app's bottom sheet, a
   * submenu a sheet over it (Vs2rG8qZ).
   * Since xwLID0Cr the same menu as the open task's ⋯ (TaskMenuBody): Add tiles that
   * open the task with that part started, When and Priority with their one-click choices, Custom…
   * and the deadline, tags and assignee in a row's editors where the menu was. A right-click
   * inside a selection of several acts on all of them (the selection bar's actions).
   */
  let shown = $state<OpenTaskMenu | null>(null);
  /**
   * Right-clicked inside a selection of several (desktop): the menu is for all of them. Decided
   * as it opens, so it stays that menu while it fades out (Done or Delete empty the selection).
   */
  let many = $state(false);
  /**
   * The tasks it opened for, when for several: Done and Delete empty the selection while the
   * menu still fades out, and it's read again then (r20e5ZqR: it threw on no tasks at all).
   */
  let manyTasks: Task[] = [];
  $effect(() => {
    const current = taskMenu.current;
    if (!current) return;
    shown = current;
    untrack(() => {
      many =
        !current.close &&
        !ws.shell.phone &&
        ws.sel.picked.size > 1 &&
        ws.sel.picked.has(current.task.id);
      manyTasks = many ? ws.sel.pickedTasks : [];
    });
  });
  const isOpen = () => taskMenu.current !== null;
  const setOpen = (open: boolean) => {
    if (!open) taskMenu.current = null;
  };
  /** Where the menu was: Custom… opens the date picker there */
  let anchor = $state<HTMLElement | null>(null);
  /** Custom… for several: the date picker for all of them (as the selection bar's) */
  let manyDate = $state(false);
  /** Which page the date picker for several opens on: Deadline opens its own */
  let manyFocus = $state<'start' | 'deadline'>('start');
  const point = $derived(
    shown && {
      getBoundingClientRect: () => new DOMRect(shown!.x, shown!.y, 0, 0),
    },
  );

  /** The day of the one-click choices (☀ 🌙 🌅) a start is on, if any */
  function dayOf(start: Due | null | undefined, evening: boolean | undefined): MenuDay | null {
    const today = ws.nav.today;
    if (start?.date === today) return evening ? 'evening' : 'today';
    if (start?.date === addDays(today, 1) && !evening) return 'tomorrow';
    return null;
  }
  const dayDate = (day: MenuDay) => (day === 'tomorrow' ? addDays(ws.nav.today, 1) : ws.nav.today);

  /** One task's menu (TaskMenuBody), from its row */
  function rowModel(s: OpenTaskMenu): TaskMenuModel {
    const { task } = s;
    const note = task.kind === 'note';
    const today = ws.nav.today;
    const open = !task.completedAt;
    const late =
      open &&
      ((!!task.start && task.start.date < today) ||
        (!!task.deadline && task.deadline.date <= today));
    const members = app.membersOf(task.listId);
    // Phones: the date, deadline and tags have their sheets in the open task (RowMetaMenu is a
    // desktop's popover).
    const phone = ws.shell.phone && !!s.onopenpart;
    const at = (part: RowMetaPart) => () => {
      if (phone) {
        const key = ({ start: 'when', deadline: 'deadline', tags: 'tag' } as const)[
          part as 'start' | 'deadline' | 'tags'
        ];
        if (key) return start!(key);
      }
      if (anchor) rowMeta.current = { task, part, at: anchor };
    };
    // Phones: once the menu's sheet has gone (its Back would close what opens).
    const openPart = s.onopenpart;
    const start =
      openPart &&
      (ws.shell.phone ? (part: TaskKey) => void afterClose(() => openPart(part)) : openPart);
    return {
      note,
      add: start && {
        subtask: !note ? () => start('subtask') : undefined,
        checklist: !note ? { on: task.checklistMode, toggle: () => start('checklist') } : undefined,
        tag: at('tags'),
        comment: () => start('comment'),
        attach: app.me?.files ? () => start('attach') : undefined,
        draw: app.me?.files ? () => start('draw') : undefined,
      },
      when: {
        day: dayOf(task.start, task.evening),
        label: task.start ? dueLabel(task.start, today) : task.someday ? m.view_someday() : null,
        tone: late ? 'late' : open && task.start?.date === today ? 'now' : null,
        set: (day) =>
          s.ondue(
            { date: dayDate(day), time: task.start?.time ?? null },
            { evening: day === 'evening', someday: false },
          ),
        custom: at('start'),
      },
      priority: { value: task.priority, set: s.onpriority },
      deadline: {
        label: task.deadline ? deadlineLabel(task.deadline, today) : null,
        open: at('deadline'),
      },
      assignee:
        members.length > 1 && !note && s.onassign
          ? { members, value: task.assignee ?? null, set: s.onassign }
          : undefined,
      done: {
        done: !!task.completedAt,
        cancelled: task.cancelled,
        toggle: () => s.ontoggle(!task.completedAt),
      },
      pin: s.onpin && open ? { pinned: !!task.pinnedAt, toggle: s.onpin } : undefined,
      move: { lists: s.lists, listId: task.listId, section: task.section, pick: s.onmove },
      link: shareUrl(ws.data.view.links, task.listId, task.id),
      duplicate: s.onduplicate,
      addToCalendar: task.start ? () => void addTaskToCalendar(task, ws.shell.phone) : undefined,
      mentions: mentionsEntry(ws.data.view.links, task, () => {
        const show = () => void (mentionedIn.task = task.id);
        if (ws.shell.phone) void afterClose(show);
        else show();
      }),
      wontdo: s.onwontdo && !task.cancelled && !note ? s.onwontdo : undefined,
      // Opens it, where the steps come as drafts under its subtasks (Ask's flag).
      steps:
        askFlag.on() && !note && open && s.onopenpart
          ? () => {
              ws.sel.open(task.id);
              void import('#lib/ai/steps.svelte.js').then((x) => x.suggestSteps(ws, task));
            }
          : undefined,
      // (A note in a notebook stays one: 1Gbh2nbZ.)
      convert:
        s.onkind && open && !(note && ws.nav.isNotebook(task.listId))
          ? () => s.onkind!(note ? 'task' : 'note')
          : undefined,
      sections: s.sections.length
        ? {
            list: s.sections,
            current: s.sections.some((x) => x.id === task.section) ? task.section : null,
            pick: s.onsection,
          }
        : undefined,
      unnest: s.onunnest,
      remove: { label: note ? m.delete_note() : m.delete_task(), run: s.ondelete },
    };
  }

  /** The same menu for the tasks selected (the selection bar's actions) */
  function manyModel(): TaskMenuModel {
    const picked = ws.sel.pickedTasks.length ? ws.sel.pickedTasks : manyTasks;
    const all = ws.batch.actions;
    const same = <T,>(f: (t: Task) => T): T | undefined => {
      const [first, ...rest] = picked;
      if (!first) return undefined;
      const value = f(first);
      return rest.every((t) => f(t) === value) ? value : undefined;
    };
    const day = same((t) => dayOf(t.start, t.evening));
    const start = same((t) => t.start?.date ?? null);
    const deadline = same((t) => t.deadline?.date ?? null);
    const priority = same((t) => t.priority);
    const members = ws.sel.pickedMembers;
    const note = picked.every((t) => t.kind === 'note');
    const listId = same((t) => t.listId);
    const sections = listId && ws.data.view.lists.find((l) => l.id === listId)?.sections;
    const links = picked.map((t) => shareUrl(ws.data.view.links, t.listId, t.id));
    // What the menu for one does, for all of them where it can (x3qFzmv0): only what's about one
    // task (its Add tiles, Suggest steps, Add to calendar) stays with the menu for one.
    return {
      count: picked.length,
      note,
      when: {
        day: day ?? null,
        label:
          start === undefined
            ? undefined
            : start === null
              ? null
              : dueLabel({ date: start, time: null }, ws.nav.today),
        set: (d) =>
          void all.ondue({
            start: { date: dayDate(d), time: null },
            someday: false,
            evening: d === 'evening',
          }),
        custom: () => {
          manyFocus = 'start';
          manyDate = true;
        },
      },
      priority: { value: priority ?? null, set: all.onpriority },
      deadline: {
        label:
          deadline === undefined
            ? undefined
            : deadline === null
              ? null
              : deadlineLabel({ date: deadline, time: null }, ws.nav.today),
        open: () => {
          manyFocus = 'deadline';
          manyDate = true;
        },
      },
      assignee:
        members.length > 1
          ? { members, value: same((t) => t.assignee ?? null), set: all.onassign }
          : undefined,
      done: { done: false, toggle: all.ondone },
      pin: { pinned: picked.every((t) => t.pinnedAt), toggle: all.onpin },
      move: {
        lists: ws.data.view.lists,
        current: same((t) => t.listId) ?? null,
        pick: all.onmove,
      },
      link: links.every((l) => l) ? links.join('\n') : undefined,
      duplicate: all.onduplicate,
      wontdo: picked.some((t) => t.kind === 'task' && !t.cancelled) ? all.onwontdo : undefined,
      convert: ws.batch.convertible(picked, note ? 'task' : 'note').length
        ? () => void all.onkind(note ? 'task' : 'note')
        : undefined,
      sections:
        listId && sections && sections.length
          ? {
              list: sections,
              current: same((t) => t.section),
              pick: (section) => void all.onmove(listId, section),
            }
          : undefined,
      unnest: picked.every((t) => t.parent) ? all.onunnest : undefined,
      remove: { label: m.menu_delete_many({ count: picked.length }), run: all.ondelete },
    };
  }
</script>

{#if shown}
  {@const { task, ontoggle, onwontdo, close } = shown}
  <span
    bind:this={anchor}
    class="pointer-events-none fixed size-0"
    style:left="{shown.x}px"
    style:top="{shown.y}px"
    aria-hidden="true"
  ></span>
  <!-- A long press on the checkbox: the two ways to close it. -->
  {#snippet closeItems(kind: MenuKind)}
    {@const P = menuParts(kind)}
    <P.Item onSelect={() => ontoggle(true)} data-testid="close-done">
      <Check />
      {m.mark_done()}
    </P.Item>
    <P.Item onSelect={onwontdo} data-testid="close-wontdo">
      <CircleSlash />
      {m.wontdo_action()}
    </P.Item>
  {/snippet}
  {#if ws.shell.phone}
    <MenuSheet
      bind:open={isOpen, setOpen}
      title={task.title || m.untitled()}
      testid="task-menu"
      sheet
    >
      {#if close}{@render closeItems('sheet')}{:else}<TaskMenuBody
          kind="sheet"
          menu={rowModel(shown)}
        />{/if}
    </MenuSheet>
  {:else}
    <DropdownMenu.Root bind:open={isOpen, setOpen}>
      <DropdownMenu.Content
        data-testid="task-menu"
        customAnchor={point}
        side="bottom"
        align={shown.align ?? 'start'}
        collisionPadding={8}
        class={close
          ? 'w-auto'
          : 'max-h-menu-full w-[18.5rem] max-w-[calc(100vw-1rem)] overflow-y-auto'}
      >
        {#if close}{@render closeItems('dropdown')}{:else}<TaskMenuBody
            kind="dropdown"
            menu={many ? manyModel() : rowModel(shown)}
            onclose={() => (taskMenu.current = null)}
          />{/if}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
{/if}
{#if manyDate && anchor}
  <DueEditor
    bind:open={manyDate}
    at={anchor}
    focus={manyFocus}
    many
    start={null}
    reminders={[]}
    repeat={null}
    onchange={({ deadline, deadlineReminders, ...rest }) =>
      Promise.all([
        ...(deadline !== undefined || deadlineReminders !== undefined
          ? [ws.batch.actions.ondeadline({ date: deadline, reminders: deadlineReminders })]
          : []),
        ...(Object.keys(rest).length ? [ws.batch.actions.ondue(rest)] : []),
      ])}
    onclear={ws.batch.actions.oncleardates}
  />
{/if}
