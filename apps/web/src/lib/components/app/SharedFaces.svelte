<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { m } from '#lib/i18n.js';
  import { sharedWith } from '#lib/shared-with.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';
  import MemberAvatar from './MemberAvatar.svelte';

  /**
   * Who else is in a list, as a row of faces (agents and the user left out): how a routine in a
   * shared list says it's shared (FuAHxeXh). Nothing while nobody else is in it.
   */
  let {
    listId,
    max = 3,
    class: className = '',
    avatarClass = 'ring-background size-4 ring-2',
    label = true,
    testid = 'shared-faces',
  }: {
    listId: string | null | undefined;
    max?: number;
    class?: string;
    /** Each face's size and ring (the ring takes the colour behind it) */
    avatarClass?: string;
    /** "Shared with …" as its tooltip and label; off inside a button that says it already */
    label?: boolean;
    testid?: string;
  } = $props();

  const people = $derived(listId ? sharedWith(listId) : []);
  const names = $derived(people.map((p) => app.nameOf(p.id, p.email)).join(', '));
</script>

{#if people.length}
  <span
    class={cn('flex shrink-0 -space-x-1', className)}
    data-testid={testid}
    role={label ? 'img' : undefined}
    aria-label={label ? m.habit_shared_with({ names }) : undefined}
    aria-hidden={label ? undefined : true}
    {...label ? tip(m.habit_shared_with({ names })) : {}}
  >
    {#each people.slice(0, max) as p (p.id)}
      <MemberAvatar userId={p.id} email={p.email} class={avatarClass} />
    {/each}
  </span>
{/if}
