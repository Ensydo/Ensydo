<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { showBackupReminder } from '#lib/local-card.js';
  import { m } from '#lib/i18n.js';
  import { isNative, reloadPage } from '#lib/native/platform.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { devFlags } from '#lib/dev-flags.svelte.js';
  import { reportError } from '#lib/report.js';
  import { ui } from '#lib/ui.svelte.js';
  import { resetApp } from '#lib/update.js';
  import { cn } from '#lib/utils.js';
  import { SettingsGroup, SettingsRow, SettingsSelect } from './index.js';
  import { devLabs } from '#lib/dev-labs.js';

  // Developer: the newest code now, past the update checks' timers. Web: the service worker and
  // cached files go (resetApp). The app: a newer APK's release page opens, else it reloads.
  let reloading = $state(false);

  async function reloadLatest() {
    reloading = true;
    try {
      if (isNative) await (await import('#lib/native/update.js')).forceAppUpdate();
      else await resetApp();
    } catch (err) {
      reportError('dev reload', err);
      void reloadPage();
    } finally {
      reloading = false;
    }
  }

  /** Developer's lab pages. English only, like the rest of Developer. */
</script>

{#snippet devAction(name: string, desc: string, run: () => void, busy: boolean, testid: string)}
  <button
    type="button"
    class="hover:bg-accent active:bg-accent flex min-h-11 items-center gap-3 px-4 py-2.5 text-start row-rule focus-ring-inset disabled:pointer-events-none disabled:opacity-50"
    disabled={busy}
    onclick={run}
    data-testid={testid}
  >
    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
      <span class="text-sm font-medium">{name}</span>
      <span class="text-muted-foreground text-meta">{desc}</span>
    </span>
    <RefreshCw class={cn('text-muted-foreground size-4 shrink-0', busy && 'animate-spin')} />
  </button>
{/snippet}

{#if prefs.devSettings.current}
  <!-- From Appearance: a debug tool, not a setting people look for. -->
  <SettingsGroup note={m.settings_this_device()}>
    <SettingsRow label={m.settings_animation_speed()} for="animation-speed">
      <SettingsSelect
        id="animation-speed"
        value={prefs.animationSpeed.current}
        options={[
          { value: '1', label: m.anim_speed_normal() },
          { value: '0.5', label: m.anim_speed_slower({ n: 2 }) },
          { value: '0.25', label: m.anim_speed_slower({ n: 4 }) },
          { value: '0.1', label: m.anim_speed_slower({ n: 10 }) },
        ]}
        onchange={(v) => (prefs.animationSpeed.current = v)}
      />
    </SettingsRow>
  </SettingsGroup>
  <SettingsGroup>
    {@render devAction(
      'Reload with the latest version',
      'Fetches the newest code from the server and restarts with it. Your data stays.',
      reloadLatest,
      reloading,
      'settings-dev-reload',
    )}
    {#if isNative}
      <button
        type="button"
        class="hover:bg-accent active:bg-accent flex min-h-11 items-center gap-3 px-4 py-2.5 text-start row-rule focus-ring-inset"
        onclick={() => {
          showBackupReminder();
          ui.settings = false;
        }}
        data-testid="settings-dev-backup-reminder"
      >
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="text-sm font-medium">Show backup reminder</span>
          <span class="text-muted-foreground text-meta"
            >The banner local mode shows while backups are off (Android: after 5 tasks, then every 7
            days). Shows it now and counts as shown.</span
          >
        </span>
        <ChevronRight class="text-muted-foreground size-4 shrink-0" />
      </button>
    {/if}
  </SettingsGroup>
  <SettingsGroup>
    <SettingsRow
      label="Send diagnostics"
      desc="What the app did in the background (syncs, notifications) goes to the server’s log, with task titles and your account, if you allow telemetry. Only on this device, and only while Developer is shown."
      for="dev-diagnostics"
    >
      <Switch id="dev-diagnostics" bind:checked={prefs.devDiagnostics.current} />
    </SettingsRow>
    <SettingsRow
      label="Calm animations"
      desc="Work that can wait (reading a sync, loading the editor) waits until nothing moves. On by default; off on this device only, to compare (tagged in telemetry)."
      for="dev-calm"
    >
      <Switch
        id="dev-calm"
        bind:checked={
          () => prefs.calm.current,
          (on) => {
            prefs.calm.current = on;
            if (on) document.documentElement.dataset.calm = 'on';
            else delete document.documentElement.dataset.calm;
          }
        }
      />
    </SettingsRow>
    {#each devFlags as flag (flag.name)}
      <SettingsRow
        label="{flag.label} (in the making)"
        desc="{flag.desc} ({flag.task}) Only on this device."
        for="dev-{flag.name}"
      >
        <Switch
          id="dev-{flag.name}"
          bind:checked={flag.state.current}
          data-testid="dev-{flag.name}"
        />
      </SettingsRow>
    {/each}
  </SettingsGroup>
  <SettingsGroup title={m.settings_section_labs()}>
    {#each devLabs as { href, name, desc } (href)}
      <!-- eslint-disable svelte/no-navigation-without-resolve -- resolved in the list -->
      <a
        {href}
        class="hover:bg-accent active:bg-accent flex min-h-11 items-center gap-3 px-4 py-2.5 row-rule focus-ring-inset"
        data-testid="settings-dev-link"
      >
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="text-sm font-medium">{name}</span>
          <span class="text-muted-foreground text-meta">{desc}</span>
        </span>
        <ChevronRight class="text-muted-foreground size-4 shrink-0" />
      </a>
      <!-- eslint-enable svelte/no-navigation-without-resolve -->
    {/each}
  </SettingsGroup>
{/if}
