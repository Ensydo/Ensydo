<script lang="ts">
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import Check from '@lucide/svelte/icons/check';
  import UserRound from '@lucide/svelte/icons/user-round';
  import UserRoundX from '@lucide/svelte/icons/user-round-x';
  import Bot from '@lucide/svelte/icons/bot';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import type { Member } from '#lib/app.svelte.js';
  import { app } from '#lib/app.svelte.js';
  import MemberAvatar from './MemberAvatar.svelte';

  /** A button that assigns a task to a member of its (shared) list. */
  let {
    value,
    members,
    me,
    onchange,
    class: className = '',
    at = null,
    open = $bindable(false),
  }: {
    value: string | null;
    members: Member[];
    /** This user's ID, shown as "you" */
    me: string | undefined;
    onchange: (assignee: string | null) => void;
    class?: string;
    /** Opened at this element (a row's avatar, V0Tfz1RQ), without a button of its own */
    at?: Element | null;
    open?: boolean;
  } = $props();

  const current = $derived(members.find((u) => u.id === value) ?? null);
  const name = (u: Member) =>
    u.id === me ? m.assignee_you({ name: app.nameOf(u.id, u.email) }) : app.nameOf(u.id, u.email);
</script>

<DropdownMenu.Root bind:open>
  {#if !at}
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="ghost"
          size="icon-sm"
          class={className}
          aria-label={current
            ? m.assigned_to({ name: app.nameOf(current.id, current.email) })
            : m.assignee_none()}
          {...tip(
            current ? m.assigned_to({ name: app.nameOf(current.id, current.email) }) : m.assign(),
          )}
          data-testid="assignee"
        >
          {#if current}
            <MemberAvatar userId={current.id} email={current.email} />
          {:else}
            <UserRound class="text-muted-foreground" />
          {/if}
        </Button>
      {/snippet}
    </DropdownMenu.Trigger>
  {/if}
  <DropdownMenu.Content
    align={at ? 'start' : 'end'}
    customAnchor={at}
    class="min-w-48"
    data-testid="assignee-menu"
  >
    <DropdownMenu.Label class="text-muted-foreground text-xs font-medium">
      {m.assign()}
    </DropdownMenu.Label>
    {#each members as u (u.id)}
      <DropdownMenu.Item onSelect={() => onchange(u.id)}>
        <MemberAvatar userId={u.id} email={u.email} />
        <span class="flex-1 truncate">{name(u)}</span>
        {#if u.agentOf}<Bot
            class="text-muted-foreground size-3.5"
            aria-label={m.agent_badge()}
            data-testid="agent-badge"
          />{/if}
        {#if value === u.id}<Check class="size-4" />{/if}
      </DropdownMenu.Item>
    {/each}
    {#if value}
      <DropdownMenu.Separator />
      <DropdownMenu.Item onSelect={() => onchange(null)}>
        <UserRoundX />
        {m.unassign()}
      </DropdownMenu.Item>
    {/if}
  </DropdownMenu.Content>
</DropdownMenu.Root>
