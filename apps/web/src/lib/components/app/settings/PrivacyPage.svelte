<script lang="ts">
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { app } from '#lib/app.svelte.js';
  import { ui } from '#lib/ui.svelte.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { m } from '#lib/i18n.js';
  import { setTelemetry } from '#lib/api.js';
  import { isExtension, isNative } from '#lib/native/platform.js';
  import { openLink } from '#lib/open.js';
  import { SITE } from '#lib/site-links.js';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import { syncTelemetry } from '#lib/telemetry.js';
  import { usage } from '#lib/usage-stats.svelte.js';
  import { passkeysAvailable } from '#lib/passkeys.js';
  import PrivacyDialog from '../PrivacyDialog.svelte';
  import DeleteAccount from '../DeleteAccount.svelte';
  import DeviceList from '../DeviceList.svelte';
  import KeySettings from '../KeySettings.svelte';
  import PasskeyList from '../PasskeyList.svelte';
  import SignInGroup from './SignInGroup.svelte';
  import { SettingsGroup, SettingsPart, SettingsRow } from './index.js';
  import type { SettingsPageProps } from './sections.js';

  /**
   * Settings › Privacy & security (Sign-in & unlock, the signed-in devices from Apps
   * & devices and Privacy in one). Local mode has no account: only the privacy part.
   */
  let { host }: SettingsPageProps = $props();

  /** This server's privacy notice, over Settings */
  let noticeOpen = $state(false);
  let telemetryBusy = $state(false);
  let telemetryError = $state<string | null>(null);
  /** Telemetry about this user on or off: saved on the server, applied here right away. */
  async function toggleTelemetry(on: boolean) {
    telemetryBusy = true;
    telemetryError = null;
    try {
      await setTelemetry(on);
      if (app.me?.telemetry) app.me.telemetry.on = on;
      syncTelemetry(app.me);
    } catch {
      telemetryError = m.settings_offline();
    } finally {
      telemetryBusy = false;
    }
  }
  /** "This option is *not* end-to-end encrypted.": the *…* part in italics. */
  const notE2ee = $derived(m.link_titles_only().split('*'));
</script>

{#if !app.local}
  <SettingsPart
    title={m.settings_security()}
    desc={app.me?.email ? m.settings_account_desc({ email: app.me.email }) : undefined}
    testid="security-part"
  >
    {#if host.open}
      <SignInGroup bind:emailEditing={ui.emailChange} />
    {/if}
    <!-- Every way in: the sign-in group (email, password, two-step), passkeys, then
         the backups. -->
    {#if passkeysAvailable()}
      <SettingsGroup title={m.settings_passkeys()} desc={m.settings_passkeys_desc_password()}>
        {#if host.open}
          <PasskeyList />
        {/if}
      </SettingsGroup>
    {/if}
    {#if host.open}
      <KeySettings />
      <section class="flex flex-col" aria-labelledby="privacy-devices">
        <h4 id="privacy-devices" class="settings-title px-4 pb-1.5">
          {m.apps_signed_in()}
        </h4>
        <DeviceList />
      </section>
    {/if}
  </SettingsPart>
{/if}

{#snippet privacy()}
  <!-- The switch next to what it sends (it was in General). The extension never sends any. -->
  {#if app.me?.telemetry?.available && !isExtension}
    <SettingsGroup>
      <SettingsRow
        label={m.settings_telemetry()}
        desc={m.settings_telemetry_desc()}
        for="telemetry"
      >
        <Switch
          id="telemetry"
          checked={app.me.telemetry.on}
          disabled={telemetryBusy}
          onCheckedChange={(on) => void toggleTelemetry(on)}
        />
      </SettingsRow>
    </SettingsGroup>
    {#if telemetryError}
      <p class="text-destructive px-4 text-sm" role="alert">{telemetryError}</p>
    {/if}
  {/if}
  <!-- Anonymous usage statistics, per device (pYYOGHqD): what the one-time question set. -->
  {#if app.me?.usageStats && !app.local && !isExtension}
    <SettingsGroup>
      <SettingsRow label={m.usage_setting()} desc={m.usage_setting_desc()} for="usage-stats">
        <Switch
          id="usage-stats"
          checked={usage.choice === 'yes'}
          onCheckedChange={(on) => usage.set(on)}
        />
      </SettingsRow>
    </SettingsGroup>
  {/if}
  <!-- Local mode has no account, so no diagnostics switch (it's an account setting on the
     server): say that nothing is sent instead of leaving people looking for it (y5xNKF5E). -->
  {#if app.local}
    <SettingsGroup>
      <p class="row-rule px-4 py-3 text-meta leading-snug" data-testid="local-diagnostics">
        <span class="text-foreground font-medium">{m.privacy_local_diagnostics()}</span>
        {#if !isExtension && app.synced.alwaysReports.current}
          <span class="text-muted-foreground">{m.privacy_local_diagnostics_always()}</span>
        {:else if app.synced.askReports.current && !isExtension}
          <span class="text-muted-foreground">{m.privacy_local_diagnostics_ask()}</span>
        {/if}
      </p>
    </SettingsGroup>
  {/if}
  <!-- Asking for a report when something goes wrong with diagnostics off (8hkzzCvi): undoes
     the prompt's Don't ask again. Synced; local mode too. -->
  {#if !isExtension}
    <SettingsGroup>
      <SettingsRow
        label={m.report_ask_setting()}
        desc={m.report_ask_setting_desc()}
        for="ask-reports"
      >
        <Switch
          id="ask-reports"
          checked={app.synced.askReports.current}
          onCheckedChange={(on) => (app.synced.askReports.current = on)}
        />
      </SettingsRow>
      <!-- Sends each report without the question (pYYOGHqD); off by default. -->
      <SettingsRow
        label={m.report_always_setting()}
        desc={m.report_always_setting_desc()}
        for="always-reports"
      >
        <Switch
          id="always-reports"
          checked={app.synced.alwaysReports.current}
          onCheckedChange={(on) => (app.synced.alwaysReports.current = on)}
        />
      </SettingsRow>
    </SettingsGroup>
  {/if}
  <!-- Titles for typed links (u16iJLeB): the Android app reads pages itself, the web only
     through the server, so it's asked for here. Its note says it's this switch alone that isn't
     end-to-end encrypted (the banner above read as "nothing is"). -->
  {#if app.me && !isNative}
    <SettingsGroup>
      <SettingsRow label={m.link_titles()} desc={m.link_titles_desc()} for="link-titles">
        <Switch
          id="link-titles"
          checked={app.synced.linkTitles.current}
          onCheckedChange={(on) => (app.synced.linkTitles.current = on)}
        />
      </SettingsRow>
      <div
        class="flex gap-2.5 row-rule px-4 py-3 text-meta leading-snug"
        data-testid="link-titles-note"
      >
        <TriangleAlert class="mt-0.5 size-4 shrink-0 text-warning" />
        <p class="text-muted-foreground">
          <span class="text-foreground font-medium"
            >{notE2ee[0]}<em>{notE2ee[1]}</em>{notE2ee[2]}</span
          >
          {m.link_titles_why()}
        </p>
      </div>
    </SettingsGroup>
  {/if}
  <!-- How it's all protected lives on the website (one source of truth); this
     server's own notice (who runs it, what it collects) opens over Settings, like on the login
     screen (the app has no /privacy page since ySnjDHzo). -->
  {#snippet row(id: string, label: string, desc: string, open: () => void, external: boolean)}
    <button
      type="button"
      class="hover:bg-accent focus-ring-inset flex min-h-11 items-center gap-3 px-4 py-2.5 text-start outline-none row-rule"
      onclick={open}
      data-testid={id}
    >
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="text-sm font-medium">{label}</span>
        <span class="text-muted-foreground truncate text-meta">{desc}</span>
      </span>
      {#if external}
        <ExternalLink class="text-muted-foreground size-4 shrink-0" />
      {:else}
        <ChevronRight class="text-muted-foreground size-4 shrink-0" />
      {/if}
    </button>
  {/snippet}
  <SettingsGroup testid="privacy-links">
    {@render row(
      'privacy-encryption',
      m.privacy_how(),
      'ensydo.com/docs/encryption',
      () => void openLink(`${SITE}docs/encryption/`),
      true,
    )}
    {@render row(
      'privacy-server',
      m.privacy_server_notice(),
      m.privacy_server_notice_desc(),
      () => (noticeOpen = true),
      false,
    )}
  </SettingsGroup>
{/snippet}
<!-- Local mode: privacy is all there is, under the page's own title. -->
{#if app.local}
  {@render privacy()}
{:else}
  <SettingsPart title={m.privacy()} desc={m.privacy_desc()} testid="privacy-part">
    {@render privacy()}
  </SettingsPart>
{/if}
{#if host.open && !app.local}
  <DeleteAccount />
{/if}
<PrivacyDialog bind:open={noticeOpen} />
