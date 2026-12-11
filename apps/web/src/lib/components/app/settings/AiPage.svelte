<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { askFlag } from '#lib/dev-flags.svelte.js';
  import { m } from '#lib/i18n.js';
  import { meaning } from '#lib/meaning/meaning.svelte.js';
  import { downloadSize } from '#lib/meaning/model.js';
  import { meaningOn } from '#lib/meaning/setting.js';
  import { isNative } from '#lib/native/platform.js';
  import { SettingsGroup, SettingsRow, SettingsSeeAlso } from './index.js';
  import AiModelSettings from './AiModelSettings.svelte';
  import AiSentSettings from './AiSentSettings.svelte';

  /**
   * Settings › Assist (plan RDDu4kBq). Search by meaning: on or off on this device, where its model
   * stands (progress shows only here and in /dev/meaning), and "Download now". Ask's model and
   * what Ask sent (cNWkU9Bm, behind the `ask` developer flag until the plan's last step).
   */
  const size = `${Math.round(downloadSize() / 1e6)} MB`;
  const status = $derived.by(() => {
    if (!meaningOn.current) return m.ai_meaning_off();
    switch (meaning.status) {
      case 'unavailable':
        return m.ai_meaning_unavailable();
      case 'absent':
        // (Local mode: only "Download now" fetches it)
        return isNative && !app.local
          ? m.ai_meaning_waiting_app({ size })
          : m.ai_meaning_absent({ size });
      case 'downloading':
        return m.ai_meaning_downloading({
          percent: Math.floor((100 * meaning.download.done) / (meaning.download.total || 1)),
        });
      case 'indexing':
        return m.ai_meaning_indexing({
          done: meaning.indexed.done,
          total: meaning.indexed.total,
        });
      case 'ready':
        return m.ai_meaning_ready();
      case 'failed':
        return m.ai_meaning_failed({ error: meaning.error ?? '' });
      default:
        return '';
    }
  });
  const canDownload = $derived(
    meaningOn.current && (meaning.status === 'absent' || meaning.status === 'failed'),
  );
  /** Off, with the model still here (~140 MB unpacked, counted against attachments' room) */
  let present = $state(false);
  $effect(() => {
    if (meaningOn.current) return;
    let gone = false;
    void meaning.present().then((p) => {
      if (!gone) present = p;
    });
    return () => {
      gone = true;
    };
  });
  async function remove() {
    await meaning.forget();
    present = false;
  }
</script>

<SettingsSeeAlso text={m.ai_see_external()} to="agents" label={m.settings_agents()} />

<SettingsGroup title={m.ai_meaning()}>
  <SettingsRow label={m.ai_meaning()} desc={m.ai_meaning_desc()} for="meaning-search">
    <Switch
      id="meaning-search"
      data-testid="meaning-search"
      checked={meaningOn.current}
      onCheckedChange={(on) => (meaningOn.current = on)}
    />
  </SettingsRow>
  {#if status}
    <SettingsRow label={status} testid="meaning-status">
      {#if canDownload}
        <Button
          variant="outline"
          size="sm"
          data-testid="meaning-download"
          onclick={() => meaning.downloadNow()}>{m.ai_download_now()}</Button
        >
      {:else if present}
        <Button
          variant="outline"
          size="sm"
          data-testid="meaning-remove"
          onclick={() => void remove()}>{m.ai_remove_model()}</Button
        >
      {/if}
    </SettingsRow>
  {/if}
</SettingsGroup>

{#if askFlag.on()}
  <AiModelSettings />
  <AiSentSettings />
{/if}
