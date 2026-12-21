<script lang="ts">
  import type { HabitWho } from '@ensydo/kernel';
  import Check from '@lucide/svelte/icons/check';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { m } from '#lib/i18n.js';
  import { cn, menuRow } from '#lib/utils.js';
  import MemberAvatar from './MemberAvatar.svelte';

  /**
   * Who does a chore in a list shared with someone (GJmdMsRM): anyone; taking turns, among the
   * members switched on (the next turn goes to whoever of them did it longest ago); or always
   * one person.
   */
  let {
    value,
    people,
    large = false,
    onchange,
  }: {
    /** null: anyone */
    value: HabitWho | null;
    /** The list's members, the user first */
    people: { id: string; email: string | null; name: string }[];
    large?: boolean;
    onchange: (who: HabitWho) => void;
  } = $props();

  const mode = $derived(value?.mode ?? 'anyone');
  const ids = $derived(people.map((p) => p.id));
  /** Who's in the turns, in the order shown (everyone, until some are switched off) */
  const inTurns = $derived(
    value?.mode === 'turns' ? value.members.filter((id) => ids.includes(id)) : ids,
  );
  const person = $derived(
    value?.mode === 'one' && ids.includes(value.person) ? value.person : null,
  );

  function pick(to: HabitWho['mode']) {
    if (to === 'anyone') onchange({ mode: 'anyone' });
    else if (to === 'turns') onchange({ mode: 'turns', members: inTurns });
    else onchange({ mode: 'one', person: person ?? ids[0]! });
  }
  function toggle(id: string, on: boolean) {
    const next = ids.filter((x) => (x === id ? on : inTurns.includes(x)));
    // Someone has to take the turns
    if (next.length) onchange({ mode: 'turns', members: next });
  }
  const MODES = [
    { id: 'anyone', label: m.who_anyone() },
    { id: 'turns', label: m.who_turns() },
    { id: 'one', label: m.who_one() },
  ] as const;
</script>

{#snippet face(p: (typeof people)[number])}
  <MemberAvatar userId={p.id} email={p.email} class="size-6" />
  <span class="min-w-0 flex-1 truncate">{p.name}</span>
{/snippet}

<div class="flex flex-col" role="radiogroup" aria-label={m.routine_who()} data-testid="routine-who">
  {#each MODES as o (o.id)}
    <button
      type="button"
      role="radio"
      aria-checked={mode === o.id}
      class={cn(menuRow(large), mode === o.id && 'font-medium')}
      data-testid="who-{o.id}"
      onclick={() => pick(o.id)}
    >
      <span class="min-w-0 flex-1 truncate">{o.label}</span>
      {#if mode === o.id}<Check class="text-primary-text ms-auto" />{/if}
    </button>
  {/each}
</div>

{#if mode === 'turns'}
  <div class="mt-1 flex flex-col border-t pt-1" data-testid="who-turns-members">
    {#each people as p (p.id)}
      {@const on = inTurns.includes(p.id)}
      <label class={cn(menuRow(large), 'hover:bg-transparent active:bg-transparent')}>
        {@render face(p)}
        <Switch
          checked={on}
          disabled={on && inTurns.length === 1}
          onCheckedChange={(v) => toggle(p.id, v)}
          aria-label={m.who_in_turns({ name: p.name })}
        />
      </label>
    {/each}
    <p class={cn('text-muted-foreground px-2 pt-1 text-xs', large && 'text-meta px-3')}>
      {m.who_turns_hint()}
    </p>
  </div>
{:else if mode === 'one'}
  <div
    class="mt-1 flex flex-col border-t pt-1"
    role="radiogroup"
    aria-label={m.who_one()}
    data-testid="who-one-person"
  >
    {#each people as p (p.id)}
      <button
        type="button"
        role="radio"
        aria-checked={person === p.id}
        class={cn(menuRow(large), person === p.id && 'font-medium')}
        onclick={() => onchange({ mode: 'one', person: p.id })}
      >
        {@render face(p)}
        {#if person === p.id}<Check class="text-primary-text ms-auto" />{/if}
      </button>
    {/each}
  </div>
{/if}
