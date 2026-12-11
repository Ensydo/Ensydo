<script lang="ts">
  import { copyText } from '#lib/copy.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { m } from '#lib/i18n.js';
  import { desktop, type DesktopInfo } from '#lib/native/desktop.js';
  import { reportError } from '#lib/report.js';
  import { SettingsGroup, SettingsRow } from './settings/index.js';

  /**
   * The desktop app's own settings (Settings › General): the quick-add shortcut and how it works
   * here (Windows' own, the Linux portal, or a command to bind), the start at login, quitting.
   */

  let info = $state<DesktopInfo | null>(null);
  let refused = $state(false);
  let copied = $state(false);

  void desktop
    ?.info()
    .then((i) => (info = i))
    .catch((err: unknown) => reportError('desktop info', err));

  const key = $derived(info?.accelerator.replaceAll('+', ' + ') ?? '');
  const shortcutText = $derived(
    !info
      ? ''
      : info.shortcut === 'command'
        ? m.settings_desktop_shortcut_command()
        : !info.registered
          ? m.settings_desktop_shortcut_taken({ key })
          : info.shortcut === 'portal'
            ? m.settings_desktop_shortcut_portal({ key })
            : m.settings_desktop_shortcut_global({ key }),
  );

  async function autostart(on: boolean) {
    if (!info) return;
    info.autostart = on;
    refused = !(await desktop?.setAutostart(on));
    if (refused) info.autostart = !on;
  }

  async function copy() {
    if (!info) return;
    await copyText(info.command);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }
</script>

{#if info}
  <SettingsGroup
    title={m.settings_desktop()}
    note={m.settings_desktop_running()}
    testid="settings-desktop"
  >
    <SettingsRow>
      <div class="flex flex-col gap-2 py-1">
        <span class="text-sm font-medium">{m.settings_desktop_shortcut()}</span>
        <span class="text-muted-foreground text-meta" data-testid="settings-desktop-shortcut"
          >{shortcutText}</span
        >
        <span class="text-muted-foreground text-meta">{m.settings_desktop_command()}</span>
        <div class="flex items-center gap-2">
          <code
            class="bg-fill-quiet min-w-0 flex-1 overflow-x-auto rounded-md px-2 py-1.5 text-xs whitespace-nowrap"
            data-testid="settings-desktop-command">{info.command}</code
          >
          <Button size="sm" variant="outline" onclick={() => void copy()}
            >{copied ? m.settings_desktop_copied() : m.settings_desktop_copy()}</Button
          >
        </div>
      </div>
    </SettingsRow>
    <SettingsRow
      label={m.settings_desktop_autostart()}
      desc={refused ? m.settings_desktop_autostart_failed() : m.settings_desktop_autostart_desc()}
      for="desktop-autostart"
    >
      <Switch
        id="desktop-autostart"
        checked={info.autostart}
        onCheckedChange={(on) => void autostart(on)}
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
