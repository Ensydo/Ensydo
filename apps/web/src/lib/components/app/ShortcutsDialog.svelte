<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { mod } from '#lib/tip.js';
  import { isApple, ui } from '#lib/ui.svelte.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { Kbd, KbdGroup } from '#lib/components/ui/kbd/index.js';
  import { TASK_KEYS } from '#lib/task-keys.js';
  import { desktop, type DesktopInfo } from '#lib/native/desktop.js';
  import { shortcutKeys } from '#lib/native/desktop-keys.js';
  import { reportError } from '#lib/report.js';

  const alt = isApple ? '⌥' : 'Alt';
  /** A key as shown in the menu (⇧U) as the overview's keys (Shift U) */
  const keysOf = (show: string) => (show.startsWith('⇧') ? ['Shift', show.slice(1)] : [show]);

  /** The desktop app's quick-add shortcut (Settings › Desktop app), read each time this opens. */
  let quickAdd = $state<DesktopInfo | null>(null);
  $effect(() => {
    if (ui.shortcuts && desktop)
      desktop
        .info()
        .then((i) => (quickAdd = i))
        .catch((err: unknown) => reportError('desktop info', err));
  });

  /** A row of the overview: its keys, or what stands in for them (keys the desktop owns). */
  type Row = { label: string; keys: string[]; text?: string };

  /**
   * Quick add from any app, in the desktop app (xBNvsl1f): its keys where the app owns them, "chosen
   * in your desktop" where the portal does; not when it's off, taken, or only a command to bind.
   */
  const anyApp = $derived.by((): Row[] => {
    const i = quickAdd;
    if (!i || i.on === false || !i.registered) return [];
    if (i.shortcut === 'global')
      return [
        { label: m.settings_desktop_shortcut(), keys: shortcutKeys(i.accelerator, i.platform) },
      ];
    if (i.shortcut === 'portal')
      return [
        { label: m.settings_desktop_shortcut(), keys: [], text: m.settings_desktop_keys_portal() },
      ];
    return [];
  });

  /** The keyboard shortcuts the app has (those in `WindowShortcuts`, the sidebar and the task's fields). */
  const groups = $derived<{ title: string; rows: Row[] }[]>([
    ...(anyApp.length ? [{ title: m.shortcuts_any_app(), rows: anyApp }] : []),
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
        { label: m.shortcut_keep_text(), keys: [alt, 'Enter'] },
        { label: m.shortcut_finish(), keys: [mod, 'Enter'] },
        { label: m.shortcut_complete(), keys: ['C'] },
        { label: m.shortcut_today(), keys: ['S'] },
        { label: m.shortcut_tomorrow(), keys: ['Shift', 'S'] },
        { label: m.shortcut_priority(), keys: ['0', '1', '2', '3'] },
        { label: m.shortcut_move(), keys: ['M'] },
        // (lib/move-key.ts)
        { label: m.shortcut_move_place(), keys: [alt, '↑', '↓'] },
        { label: m.shortcut_move_column(), keys: [alt, 'Shift', '←', '→'] },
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
  <Dialog.Content class="max-h-dialog overflow-y-auto sm:max-w-md" data-testid="shortcuts">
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
              {#if row.text}
                <span class="text-muted-foreground text-meta shrink-0">{row.text}</span>
              {:else}
                <KbdGroup class="shrink-0">
                  {#each row.keys as key (key)}<Kbd>{key}</Kbd>{/each}
                </KbdGroup>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  </Dialog.Content>
</Dialog.Root>
