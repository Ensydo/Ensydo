<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { guessName, saveName } from '#lib/ask-name.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import NameEncrypted from './NameEncrypted.svelte';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * "Add your name so Alice knows it's you" (ddtwhtV0): one line with a field, shown only while
   * the user's profile has no name. For the moments others first see them: sharing a list (the
   * share dialog renders it) and answering an invitation (InvitationBanner). Gone once saved.
   */
  let {
    who = null,
    class: className = '',
  }: {
    /** Who will see the name (the person invited, the one who invited) */
    who?: string | null;
    class?: string;
  } = $props();

  const { data } = getWorkspace();
  const uid = $props.id();
  const profile = $derived(app.profileOf(app.me?.id));
  const shown = $derived(!!app.me && !app.me.local && !!profile && !profile.name);
  // Started from a guess from the email ("bob.smith@…" → Bob).
  let name = $state(guessName(app.me?.email));
  let busy = $state(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    e.stopPropagation();
    const space = app.profileSpace;
    if (!data.reader() || !space || busy || !name.trim()) return;
    busy = true;
    try {
      await data.edit(() => saveName(data.engine(), space, name));
    } finally {
      busy = false;
    }
  }
</script>

{#if shown}
  <form class={cn('flex flex-col gap-1.5', className)} onsubmit={submit} data-testid="name-prompt">
    <label for="{uid}-name" class="text-sm font-medium">
      {who ? m.name_prompt({ name: who }) : m.name_prompt_they()}
    </label>
    <div class="flex gap-2">
      <Input
        id="{uid}-name"
        class="h-control-lg min-w-0 flex-1"
        bind:value={name}
        maxlength={100}
        autocomplete="given-name"
        placeholder={m.name_label()}
      />
      <Button type="submit" size="lg" disabled={busy || !name.trim()}>
        {m.action_save()}
      </Button>
    </div>
    <NameEncrypted />
  </form>
{/if}
