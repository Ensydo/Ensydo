<script lang="ts">
  import { fingerprint } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ProfileSettings from '../ProfileSettings.svelte';
  import { SettingsGroup, SettingsRow } from './index.js';
  import type { SettingsPageProps } from './sections.js';

  let { host }: SettingsPageProps = $props();
  const { data } = getWorkspace();

  /** This user's sharing key fingerprint (derived from the master key). */
  let myFingerprint = $state<string | null>(null);
  $effect(() => {
    const engine = data.reader();
    if (!host.open || !engine || engine.locked) return;
    void engine
      .shareIdentity()
      .then((id) => fingerprint(id))
      .then((f) => (myFingerprint = f));
  });
</script>

<ProfileSettings />
<!-- The fingerprint is what people you share with check you by, so it sits with what they
     see of you (it was alone in a Sharing section). -->
{#if !app.local}
  <SettingsGroup title={m.settings_fingerprint()} note={m.settings_fingerprint_desc()}>
    <SettingsRow>
      <p class="font-mono text-sm tracking-wide" data-testid="my-fingerprint">
        {myFingerprint ?? '…'}
      </p>
    </SettingsRow>
  </SettingsGroup>
{/if}
