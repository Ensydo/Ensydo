<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { mod } from '#lib/tip.js';
  import { isApple, ui } from '#lib/ui.svelte.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { Kbd, KbdGroup } from '#lib/components/ui/kbd/index.js';
  import { TASK_KEYS } from '#lib/task-keys.js';

  /** A key as shown in the menu (⇧U) as the overview's keys (Shift U) */
  const keysOf = (show: string) => (show.startsWith('⇧') ? ['Shift', show.slice(1)] : [show]);

  /** The keyboard shortcuts the app has (those in `WindowShortcuts`, the sidebar and the task's fields). */
  const groups = $derived([
    {
      title: m.shortcuts_general(),
      rows: [
        { label: m.shortcut_new_task(), keys: ['T'] },
        { label: m.shortcut_new_below(), keys: ['T'] },
        { label: m.shortcut_new_in_section(), keys: ['T'] },
        { label: m.shortcut_new_in_inbox(), keys: ['I'] },
        { label: m.shortcut_new_note(), keys: ['N'] },
        { label: m.shortcut_new_habit(), keys: ['H'] },
        { label: m.shortcut_new_section(), keys: ['S'] },
        { label: m.shortcut_filter(), keys: ['F'] },
        { label: m.shortcut_list_view(), keys: ['L'] },
        { label: m.shortcut_board_view(), keys: ['B'] },
        { label: m.shortcut_search(), keys: ['/'] },
        { label: m.shortcut_search(), keys: [mod, 'K'] },
        { label: m.shortcut_commands(), keys: [mod, 'K', '>'] },
        { label: m.shortcut_sidebar(), keys: [mod, '\\'] },
        { label: m.shortcut_settings(), keys: [mod, ','] },
        { label: m.shortcut_undo(), keys: [mod, 'Z'] },
        { label: m.shortcut_close(), keys: ['Esc'] },
        { label: m.shortcut_help(), keys: ['?'] },
      ],
    },
    {
      title: m.shortcuts_tasks(),
      rows: [
        { label: m.shortcut_submit_title(), keys: ['Enter'] },
        { label: m.shortcut_add_again(), keys: ['Shift', 'Enter'] },
        { label: m.shortcut_to_description(), keys: ['Tab'] },
        { label: m.shortcut_keep_text(), keys: [isApple ? '⌥' : 'Alt', 'Enter'] },
        { label: m.shortcut_finish(), keys: [mod, 'Enter'] },
        { label: m.shortcut_complete(), keys: ['C'] },
        { label: m.shortcut_today(), keys: ['S'] },
        { label: m.shortcut_tomorrow(), keys: ['Shift', 'S'] },
        { label: m.shortcut_priority(), keys: ['0', '1', '2', '3'] },
        { label: m.shortcut_move(), keys: ['M'] },
      ],
    },
    {
      // The task menu's other keys (lib/task-keys.ts, xwLID0Cr)
      title: m.shortcuts_task_menu(),
      rows: (
        [
          ['subtask', m.add_subtask()],
          ['checklist', m.checklist_on()],
          ['tag', m.add_tag()],
          ['comment', m.comment_add()],
          ['attach', m.attach_file()],
          ['draw', m.attach_drawing()],
          ['evening', m.quick_evening()],
          ['when', m.when()],
          ['deadline', m.deadline()],
          ['pin', m.pin_task()],
          ['link', m.copy_link()],
          ['duplicate', m.duplicate()],
          ['wontdo', m.wontdo_action()],
          ['follow', m.follow_task()],
          ['activity', m.history_tab()],
          ['convert', m.convert_to_note()],
          ['delete', m.delete_task()],
        ] as const
      ).map(([id, label]) => ({ label, keys: keysOf(TASK_KEYS[id].show) })),
    },
  ]);
</script>

<Dialog.Root bind:open={ui.shortcuts}>
  <Dialog.Content class="max-h-[85dvh] overflow-y-auto sm:max-w-md" data-testid="shortcuts">
    <Dialog.Header>
      <Dialog.Title>{m.shortcuts_title()}</Dialog.Title>
    </Dialog.Header>
    {#each groups as group (group.title)}
      <section>
        <h3 class="section-label mb-1">{group.title}</h3>
        <ul class="divide-border divide-y">
          {#each group.rows as row (row.label + row.keys.join())}
            <li class="flex items-center justify-between gap-4 py-1.5">
              <span>{row.label}</span>
              <KbdGroup class="shrink-0">
                {#each row.keys as key (key)}<Kbd>{key}</Kbd>{/each}
              </KbdGroup>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  </Dialog.Content>
</Dialog.Root>
