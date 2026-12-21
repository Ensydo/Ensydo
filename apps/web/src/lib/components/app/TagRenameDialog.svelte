<script lang="ts">
  import { tick } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { m } from '#lib/i18n.js';
  import { releaseKeyboard } from '#lib/keyboard.svelte.js';
  import { cleanTagName } from '@ensydo/kernel';
  import { tagKey } from '#lib/tasks.js';
  import BottomSheet from './BottomSheet.svelte';

  /**
   * Renames a tag (and the tags inside it). A name another tag has merges them: said below the
   * field. A slash nests the tag inside another.
   */
  let {
    tag,
    tags,
    phone = false,
    onsave,
    onclose,
  }: {
    /** The tag to rename; null closes it */
    tag: string | null;
    /** The tags that exist */
    tags: string[];
    phone?: boolean;
    onsave: (from: string, to: string) => void;
    onclose: () => void;
  } = $props();

  let name = $state('');
  let input = $state<HTMLInputElement | null>(null);
  let editing: string | null = null;

  $effect(() => {
    if (tag !== editing) {
      editing = tag;
      if (tag) {
        name = tag;
        void tick().then(() => {
          input?.focus();
          input?.select();
        });
      }
    }
  });

  const clean = $derived(cleanTagName(name));
  /** Another tag already has this name */
  const merging = $derived(
    !!tag &&
      !!clean &&
      tagKey(clean) !== tagKey(tag) &&
      tags.find((t) => tagKey(t) === tagKey(clean)),
  );

  function save(e?: SubmitEvent) {
    e?.preventDefault();
    if (tag && clean) onsave(tag, clean);
    onclose();
  }
</script>

{#snippet field()}
  <Input
    bind:ref={input}
    bind:value={name}
    aria-label={m.tag_name()}
    placeholder={m.tag_name()}
    data-testid="tag-rename-input"
    enterkeyhint="done"
    maxlength={64}
  />
  {#if merging}
    <p class="text-muted-foreground -mt-2 text-xs" data-testid="tag-rename-merge">
      {m.tag_rename_merge({ tag: merging })}
    </p>
  {/if}
{/snippet}

{#if phone}
  <BottomSheet
    bind:open={() => !!tag, (o) => !o && onclose()}
    label={m.tag_rename_title()}
    class="px-4 pt-1 pb-[env(safe-area-inset-bottom)]"
    testid="tag-rename"
    onclosed={() => void tick().then(releaseKeyboard)}
  >
    <form class="flex flex-col gap-4" onsubmit={save}>
      <span class="text-muted-foreground text-sm font-semibold">{m.tag_rename_title()}</span>
      {@render field()}
      <Button
        size="lg"
        type="submit"
        class="mb-3 w-full rounded-surface text-base"
        disabled={!clean}
      >
        {m.action_save()}
      </Button>
    </form>
  </BottomSheet>
{:else}
  <Dialog.Root open={!!tag} onOpenChange={(o) => !o && onclose()}>
    <Dialog.Content class="gap-4 sm:max-w-sm" data-testid="tag-rename">
      <form class="flex min-w-0 flex-col gap-4" onsubmit={save}>
        <Dialog.Header>
          <Dialog.Title class="text-muted-foreground text-sm font-semibold">
            {m.tag_rename_title()}
          </Dialog.Title>
          <Dialog.Description class="sr-only">{m.tag_rename_desc()}</Dialog.Description>
        </Dialog.Header>
        {@render field()}
        <Dialog.Footer>
          <Button variant="outline" onclick={onclose}>{m.action_cancel()}</Button>
          <Button type="submit" disabled={!clean}>{m.action_save()}</Button>
        </Dialog.Footer>
      </form>
    </Dialog.Content>
  </Dialog.Root>
{/if}
