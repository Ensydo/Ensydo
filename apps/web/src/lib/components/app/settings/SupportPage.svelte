<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { billing } from '#lib/billing.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { m } from '#lib/i18n.js';
  import { openLink } from '#lib/open.js';
  import { SettingsGroup, SettingsRow } from './index.js';

  /**
   * Settings › Support Ensydo (servers without billing, never in the Play build: support.ts),
   * where the sidebar's button leads: what support is for and where it goes, and the switch that
   * hides that button and the one-time request (synced `supportPrompts`), never this page.
   */
</script>

{#if billing.donate}
  {@const url = billing.donate.url}
  <SettingsGroup testid="support">
    <SettingsRow label={m.support_row()} desc={m.support_offer_detail()}>
      <Button size="sm" onclick={() => void openLink(url)} data-testid="support-open"
        >{m.support_donate()} ↗</Button
      >
    </SettingsRow>
    <SettingsRow label={m.support_toggle()} desc={m.support_toggle_desc()} for="support-prompts">
      <Switch
        id="support-prompts"
        bind:checked={
          () => app.synced.supportPrompts.current, (v) => (app.synced.supportPrompts.current = v)
        }
      />
    </SettingsRow>
  </SettingsGroup>
{/if}
