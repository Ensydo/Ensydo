<script lang="ts">
  import Compass from '@lucide/svelte/icons/compass';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { m } from '#lib/i18n.js';
  import { tips } from '#lib/tips.svelte.js';
  import { guide } from '#lib/guide.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import HelpTips from '../HelpTips.svelte';
  import { SettingsGroup, SettingsRow } from './index.js';
  import type { SettingsPageProps } from './sections.js';

  let { host }: SettingsPageProps = $props();
  const { lists } = getWorkspace();

  /** Reset tips was pressed (it says so until Settings closes) */
  let tipsReset = $state(false);
</script>

{#snippet card(
  Icon: typeof Compass,
  title: string,
  desc: string,
  go: string,
  testid: string,
  buttonTestid: string,
  onclick: () => void,
)}
  <section
    class="bg-card ring-outline rounded-page flex items-center gap-4 p-5 ring-1 max-sm:flex-col max-sm:items-stretch"
    data-testid={testid}
  >
    <div class="flex min-w-0 flex-1 items-start gap-4">
      <span
        class="bg-primary/12 text-primary-text flex size-11 shrink-0 items-center justify-center rounded-xl"
        ><Icon class="size-5.5" /></span
      >
      <div class="flex min-w-0 flex-col gap-1">
        <h4 class="text-base font-semibold">{title}</h4>
        <p class="text-muted-foreground text-sm">{desc}</p>
      </div>
    </div>
    <Button class="shrink-0" data-testid={buttonTestid} {onclick}>{go}</Button>
  </section>
{/snippet}

<!-- The showcase first, above the tip cards, as the page's one big
     action (needs to be more prominent). Send feedback has its own page. -->
{@render card(
  Compass,
  m.help_showcase(),
  m.help_showcase_desc(),
  m.help_showcase_go(),
  'help-tour',
  'settings-add-showcase',
  () => {
    host.close();
    void lists.addShowcase();
  },
)}
<HelpTips close={() => host.close()} />
<SettingsGroup>
  <SettingsRow label={m.settings_guide()} desc={m.settings_guide_desc()}>
    <Button
      variant="outline"
      size="sm"
      data-testid="settings-guide-restart"
      onclick={() => {
        host.close();
        guide.restart();
      }}>{m.settings_guide_go()}</Button
    >
  </SettingsRow>
  <SettingsRow label={m.settings_tips()} desc={m.settings_tips_desc()} for="tips">
    <Switch id="tips" bind:checked={() => tips.on, (v) => (tips.on = v)} />
  </SettingsRow>
  <SettingsRow label={tipsReset ? m.settings_tips_reset_done() : m.settings_tips_reset()}>
    <Button
      variant="outline"
      size="sm"
      data-testid="settings-reset-tips"
      aria-label={tipsReset ? m.settings_tips_reset_done() : m.settings_tips_reset()}
      disabled={tipsReset}
      onclick={() => {
        tips.reset();
        tipsReset = true;
      }}>{m.tips_reset_go()}</Button
    >
  </SettingsRow>
</SettingsGroup>
