<script lang="ts">
  import { copyText } from '#lib/copy.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Kbd, KbdGroup } from '#lib/components/ui/kbd/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { m } from '#lib/i18n.js';
  import { desktop, type DesktopInfo } from '#lib/native/desktop.js';
  import { shortcutKeys, shortcutOf } from '#lib/native/desktop-keys.js';
  import { reportError } from '#lib/report.js';
  import { SettingsGroup, SettingsRow } from './index.js';

  /**
   * Settings › Desktop app (xBNvsl1f, option A of its lab), only in the desktop app: the quick-add
   * shortcut (on or off; its keys recorded here where the app owns them, Windows and macOS; on
   * KDE and GNOME 48+ the desktop owns them; elsewhere only the command), and the app in the
   * background (start at login, quitting).
   */

  let info = $state<DesktopInfo | null>(null);
  let recording = $state(false);
  let taken = $state(false);
  let refused = $state(false);
  let copied = $state(false);
  let ownKey = $state(false);

  void desktop
    ?.info()
    .then((i) => (info = i))
    .catch((err: unknown) => reportError('desktop info', err));

  const on = $derived(info?.on !== false);
  /** The app records the keys itself (Windows, macOS); the portal's are the desktop's. */
  const changeable = $derived(info?.shortcut === 'global' && !!desktop?.setQuickAdd);
  const keys = $derived(info ? shortcutKeys(info.accelerator, info.platform) : []);
  const isDefault = $derived(
    !info?.defaultAccelerator || info.accelerator === info.defaultAccelerator,
  );
  /** On, but the keys didn't register: another app has them, or the portal refused. */
  const unregistered = $derived(!!info && on && info.shortcut !== 'command' && !info.registered);

  const note = $derived(
    !info
      ? ''
      : info.shortcut === 'command'
        ? m.settings_desktop_note_command()
        : info.shortcut === 'portal'
          ? !on
            ? m.settings_desktop_note_portal_off()
            : unregistered
              ? m.settings_desktop_note_portal_refused()
              : m.settings_desktop_note_portal()
          : on
            ? m.settings_desktop_note_global()
            : undefined,
  );

  async function setQuickAdd(next: string | null) {
    if (!info || !desktop?.setQuickAdd) return;
    recording = false;
    try {
      const done = await desktop.setQuickAdd(next);
      if (done) {
        const { taken: wasTaken, ...rest } = done;
        info = rest;
        taken = wasTaken;
        return;
      }
    } catch (err) {
      reportError('desktop quick add', err);
    }
    // Refused or failed: the switch goes back to what's in use.
    info = (await desktop.info().catch(() => null)) ?? { ...info };
  }

  /** While recording: Escape cancels, modifiers wait for their key, the rest becomes the keys. */
  function record(e: KeyboardEvent) {
    if (!recording || !info) return;
    // Tab moves on, as anywhere: it ends recording.
    if (e.key === 'Tab') {
      recording = false;
      return;
    }
    // Nothing else hears it: not the app's own keys, not Escape closing Settings.
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      recording = false;
      return;
    }
    const next = shortcutOf(e, info.platform);
    if (next) void setQuickAdd(next);
  }

  async function autostart(next: boolean) {
    if (!info) return;
    info.autostart = next;
    refused = !(await desktop?.setAutostart(next));
    if (refused) info.autostart = !next;
  }

  async function copy() {
    if (!info) return;
    await copyText(info.command);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }
</script>

<svelte:window onkeydowncapture={record} />

{#if info}
  <SettingsGroup title={m.settings_desktop_shortcut()} {note} testid="desktop-quick-add">
    {#if info.shortcut !== 'command'}
      <SettingsRow label={m.settings_desktop_shortcut_on()} for="desktop-quick-add-on">
        <Switch
          id="desktop-quick-add-on"
          checked={on}
          disabled={!desktop?.setQuickAdd}
          onCheckedChange={(next) => void setQuickAdd(next ? info!.accelerator : null)}
        />
      </SettingsRow>
      {#if on}
        <SettingsRow
          label={m.settings_desktop_keys()}
          desc={info.shortcut === 'global' && (taken || unregistered) && !recording
            ? m.settings_desktop_taken()
            : undefined}
        >
          <div class="flex items-center gap-2">
            {#if recording}
              <span class="text-muted-foreground text-meta" aria-live="polite"
                >{m.settings_desktop_keys_record()}</span
              >
            {:else if info.shortcut === 'portal'}
              <span class="text-muted-foreground text-meta">{m.settings_desktop_keys_portal()}</span
              >
            {:else}
              <KbdGroup data-testid="desktop-quick-add-keys">
                {#each keys as k (k)}<Kbd>{k}</Kbd>{/each}
              </KbdGroup>
            {/if}
            {#if changeable && !isDefault && !recording}
              <Button
                size="sm"
                variant="ghost"
                title={m.settings_desktop_reset_title({
                  key: shortcutKeys(info.defaultAccelerator!, info.platform).join(' + '),
                })}
                onclick={() => void setQuickAdd(info!.defaultAccelerator!)}
                >{m.editor_reset()}</Button
              >
            {/if}
            {#if changeable}
              <Button
                size="sm"
                variant="outline"
                onclick={() => {
                  recording = !recording;
                  taken = false;
                }}
                data-testid="desktop-quick-add-change"
                >{recording ? m.action_cancel() : m.settings_desktop_change()}</Button
              >
            {/if}
          </div>
        </SettingsRow>
      {/if}
    {/if}
    {#if info.shortcut !== 'global'}
      <SettingsRow>
        {#if info.shortcut === 'command' || unregistered || ownKey}
          <div class="flex items-center gap-2 py-1">
            <code
              class="bg-fill-quiet min-w-0 flex-1 overflow-x-auto rounded-md px-2 py-1.5 text-xs whitespace-nowrap"
              data-testid="settings-desktop-command">{info.command}</code
            >
            <Button size="sm" variant="outline" onclick={() => void copy()}
              >{copied ? m.settings_desktop_copied() : m.settings_desktop_copy()}</Button
            >
          </div>
        {:else}
          <Button variant="ghost" size="sm" class="self-start" onclick={() => (ownKey = true)}
            >{m.settings_desktop_show_command()}</Button
          >
        {/if}
      </SettingsRow>
    {/if}
  </SettingsGroup>
  <SettingsGroup
    title={m.settings_desktop_background()}
    note={m.settings_desktop_running()}
    testid="desktop-background"
  >
    <SettingsRow
      label={m.settings_desktop_autostart()}
      desc={refused ? m.settings_desktop_autostart_failed() : undefined}
      for="desktop-autostart"
    >
      <Switch
        id="desktop-autostart"
        checked={info.autostart}
        onCheckedChange={(next) => void autostart(next)}
      />
    </SettingsRow>
    <SettingsRow label={m.settings_desktop_quit()}>
      <Button
        variant="outline"
        size="sm"
        onclick={() => void desktop?.quit()}
        aria-label={m.settings_desktop_quit()}
        data-testid="desktop-quit">{m.action_quit()}</Button
      >
    </SettingsRow>
  </SettingsGroup>
{/if}
