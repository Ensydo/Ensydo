<script lang="ts">
  import { openSite, SITE_DOWNLOADS } from '#lib/site-links.js';
  import Check from '@lucide/svelte/icons/check';
  import { ANDROID_PAGE, androidApp, appLink } from '#lib/android-app.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import type { StepId, StepState } from '#lib/get-started.js';
  import { getStarted } from '#lib/get-started.svelte.js';
  import { m } from '#lib/i18n.js';
  import { enableNotifications, pushFailed } from '#lib/notifications.js';
  import { ui } from '#lib/ui.svelte.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { app } from '#lib/app.svelte.js';
  import { isDesktop, isNative } from '#lib/native/platform.js';
  import { funnel, offerButton, openSyncFlow } from '#lib/sync-flow.svelte.js';
  import type { SettingsSection } from './settings/section-ids.js';

  /**
   * The Get started checklist's steps (lib/get-started.svelte.ts). `card`: the one step the card
   * atop the Inbox and Today shows (`getStarted.card`); `list`: every step with where it stands,
   * in the row opened in place (a skipped one is checked off like a done one: sxUbcBqy).
   */
  let { mode }: { mode: 'card' | 'list' } = $props();
  const { nav, shell, lists, data } = getWorkspace();

  const android = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
  /** Where "Download" goes: the APK page, or Google Play where the server says so (vRcXnnYn) */
  let androidHref = $state(ANDROID_PAGE);
  if (android) void androidApp().then((kind) => kind === 'play' && (androidHref = appLink('play')));
  /** A phone (the app, or a phone's browser): "Other devices" asks about a computer */
  const onPhone =
    isNative ||
    (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));
  const btn = $derived(shell.phone ? 'default' : 'sm');

  function settings(section: SettingsSection) {
    ui.settingsSection = section;
    ui.settings = true;
  }

  /** A task without a date opened, where its date is set (the newest first) */
  function pickDate() {
    let found = null;
    for (const t of data.view.tasks.values())
      if (t.kind === 'task' && !t.start && !t.completedAt && !t.deletedAt) found = t;
    if (found) nav.openFound(found);
  }

  interface Step {
    title: string;
    desc: string;
    go?: { label: string; run?: () => unknown; href?: string };
    /** A line under the buttons (the price after the free days) */
    then?: string | null;
    /**
     * The second button: Skip (the step stays in the list, skipped), Later (backups), or Just
     * this device ("Other devices": ticks it off for good)
     */
    second?: 'skip' | 'later' | 'only-here';
  }

  function step(id: StepId): Step {
    switch (id) {
      case 'task':
        return { title: m.start_step_task(), desc: '' };
      case 'date':
        return {
          title: m.start_step_date(),
          desc: m.start_step_date_desc(),
          go: { label: m.start_step_date_go(), run: pickDate },
          second: 'skip',
        };
      case 'showcase':
        return {
          title: m.start_step_showcase(),
          desc: m.start_step_showcase_desc(),
          go: { label: m.start_step_showcase_go(), run: () => void lists.addShowcase() },
          second: 'skip',
        };
      case 'phone':
        return android
          ? {
              title: m.start_step_android(),
              desc: m.start_step_android_desc(),
              go: { label: m.start_step_android_go(), href: androidHref },
              second: 'skip',
            }
          : {
              title: m.start_step_phone(),
              desc: m.start_step_phone_desc(),
              go: { label: m.start_step_phone_go(), run: () => openSite(SITE_DOWNLOADS) },
              second: 'skip',
            };
      case 'devices': {
        const offer = offerButton(m.start_step_devices_sync());
        return {
          title: onPhone ? m.start_step_devices_computer() : m.start_step_devices_phone(),
          desc: onPhone
            ? m.start_step_devices_desc_phone()
            : isDesktop
              ? m.start_step_devices_desc_computer()
              : m.start_step_devices_desc_browser(),
          go: { label: offer.label, run: () => openSyncFlow('get-started') },
          then: offer.then,
          second: 'only-here',
        };
      }
      case 'extension':
        // Local mode: it reads from the account, so it starts with syncing (mockup E).
        if (app.local) {
          const offer = offerButton(m.start_step_extension_local_go());
          return {
            title: m.start_step_extension(),
            desc: m.sync_needed_account_desc(),
            go: { label: offer.label, run: () => openSyncFlow('extension') },
            then: offer.then,
            second: 'skip',
          };
        }
        return {
          title: m.start_step_extension(),
          desc: m.start_step_extension_desc(),
          go: { label: m.start_step_extension_go(), run: () => openSite(SITE_DOWNLOADS) },
          second: 'skip',
        };
      case 'reminders':
        return getStarted.blocked
          ? {
              title: m.start_step_reminders(),
              desc: m.start_step_reminders_blocked(),
              second: 'skip',
            }
          : {
              title: m.start_step_reminders(),
              desc: m.start_step_reminders_desc(),
              go: {
                label: m.start_step_reminders_go(),
                run: async () => {
                  // Never a button that does nothing: a browser whose push service refuses
                  // (Brave without Google's push) says so (uoHugVOz).
                  await enableNotifications().catch((e: unknown) =>
                    feedback.note(
                      pushFailed(e) ? m.notifications_push_failed() : m.settings_offline(),
                    ),
                  );
                  getStarted.checks++;
                },
              },
              second: 'skip',
            };
      case 'backup':
        return {
          title: m.start_step_backup(),
          desc: m.start_step_backup_desc(),
          go: {
            label: m.start_step_backup_go(),
            run: () => {
              ui.backupTurnOn = true;
              settings('data');
            },
          },
          second: 'later',
        };
      case 'import':
        return {
          title: m.start_step_import(),
          desc: m.start_step_import_desc(),
          go: { label: m.start_step_import_go(), run: () => settings('import') },
          second: 'skip',
        };
    }
  }

  /** The "Other devices" card's timing, for the funnel's counts (Z2BjxUrE): no content */
  function cue() {
    const d = getStarted.devices;
    const days = d?.since ? Math.floor((Date.now() - d.since) / 86_400_000) : -1;
    return { tasks: d?.tasks ?? -1, days };
  }
  $effect(() => {
    const card = getStarted.card;
    if (card === 'devices') funnel('shown', { entry: 'get-started', ...cue() });
    else if (card === 'extension' && app.local) funnel('shown', { entry: 'extension' });
  });

  function later() {
    getStarted.later();
    feedback.note(m.start_later_note());
  }
</script>

{#snippet buttons(id: StepId, s: Step, state: StepState, primary: boolean)}
  {#if s.go || (s.second && state === 'open' && (mode === 'card' || s.second !== 'later'))}
    <div class="mt-1.5 flex flex-wrap gap-2">
      {#if s.go}
        <Button
          size={btn}
          variant={primary ? 'default' : 'outline'}
          href={s.go.href}
          target={s.go.href ? '_blank' : undefined}
          rel={s.go.href ? 'noopener' : undefined}
          onclick={s.go.run}
          data-testid="start-go">{s.go.label}</Button
        >
      {/if}
      <!-- Later only on the card: in the list, backups just wait with their button. -->
      {#if s.second === 'later' && mode === 'card'}
        <Button
          size={btn}
          variant="ghost"
          class="text-muted-foreground"
          onclick={later}
          data-testid="start-later">{m.start_later()}</Button
        >
      {:else if s.second === 'only-here' && state === 'open'}
        <Button
          size={btn}
          variant="ghost"
          class="text-muted-foreground"
          onclick={() => {
            funnel('only-here', cue());
            getStarted.mark(id);
          }}
          data-testid="start-only-here">{m.start_step_devices_no()}</Button
        >
      {:else if s.second === 'skip' && state === 'open'}
        <Button
          size={btn}
          variant="ghost"
          class="text-muted-foreground"
          onclick={() => getStarted.skip(id)}
          data-testid="start-skip">{m.start_skip()}</Button
        >
      {/if}
    </div>
    {#if s.then}
      <p class="text-muted-foreground text-xs" data-testid="start-then">{s.then}</p>
    {/if}
  {/if}
{/snippet}

{#if mode === 'card'}
  {#if getStarted.card}
    {@const id = getStarted.card}
    {@const s = step(id)}
    <div class="flex flex-col gap-1" data-testid="start-step" data-step={id} data-state="open">
      <p class="text-row leading-snug font-semibold sm:text-sm">{s.title}</p>
      <p class="text-muted-foreground text-sm leading-snug text-pretty sm:text-meta">{s.desc}</p>
      {@render buttons(id, s, 'open', true)}
    </div>
  {/if}
{:else}
  <ul class="flex flex-col gap-3.5" data-testid="start-steps">
    {#each getStarted.steps as { id, state } (id)}
      {@const s = step(id)}
      {@const checked = state !== 'open'}
      <li class="flex items-start gap-3" data-testid="start-step" data-step={id} data-state={state}>
        <span
          class={cn(
            'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px]',
            checked && 'border-success bg-success text-white',
            !checked && 'border-muted-foreground/50',
          )}
          aria-hidden="true"
        >
          {#if checked}<Check class="size-3.5" strokeWidth={3} />{/if}
        </span>
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <p
            class={cn(
              'text-row leading-snug font-medium sm:text-sm',
              checked && 'text-muted-foreground line-through decoration-muted-foreground/40',
            )}
          >
            {s.title}
            {#if checked}<span class="sr-only"
                >({state === 'skipped' ? m.start_skipped() : m.start_done()})</span
              >{/if}
          </p>
          {#if !checked}
            <p class="text-muted-foreground text-sm leading-snug text-pretty sm:text-meta">
              {s.desc}
            </p>
            {@render buttons(id, s, state, false)}
          {/if}
        </div>
      </li>
    {/each}
  </ul>
{/if}
