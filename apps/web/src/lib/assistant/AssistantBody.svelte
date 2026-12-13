<script lang="ts">
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Bot from '@lucide/svelte/icons/bot-message-square';
  import X from '@lucide/svelte/icons/x';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import CalendarDays from '@lucide/svelte/icons/calendar-days';
  import Plus from '@lucide/svelte/icons/plus';
  import Check from '@lucide/svelte/icons/check';
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { assistant } from './state.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as InputGroup from '#lib/components/ui/input-group/index.js';

  /**
   * The Assistant (RDDu4kBq, behind its flag): what the Assistant shows, in the task panel's place
   * (DetailCard) or the overlay where there's no room for it (AssistantPanel). Its conversation is
   * demo content: no model is wired up yet.
   */
  let { panel = false }: { panel?: boolean } = $props();
  const { nav } = getWorkspace();
  const where = $derived(nav.list?.name ?? m.tool_history());
  let applied = $state(false);
  let text = $state('');
</script>

<div
  class={['flex min-h-0 flex-1 flex-col', panel && '-mx-6 -mt-5 -mb-3 h-full']}
  style:--asst-pad={panel ? '1.5rem' : '1rem'}
  style:--asst-pad-in={panel ? '1.25rem' : '0.75rem'}
  data-testid="assistant-body"
>
  <!-- eslint-disable ensydo-style/arbitrary-values -- the phone's safe area has no token -->
  <header
    class="flex h-13 shrink-0 items-center gap-2 px-(--asst-pad) max-md:pt-[env(safe-area-inset-top)]"
  >
    <!-- eslint-enable ensydo-style/arbitrary-values -->
    <Bot class="text-muted-foreground size-4" />
    <h2 class="text-row font-semibold">{m.assistant_title()}</h2>
    <span class="bg-muted text-muted-foreground rounded-pill px-2 text-tiny leading-5"
      >{m.assistant_demo()}</span
    >
    <span class="flex-1"></span>
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={m.close_menu()}
      onclick={() => (assistant.open = false)}
    >
      <X />
    </Button>
  </header>

  <div class="flex-1 space-y-4 overflow-y-auto px-(--asst-pad) pb-4 text-sm">
    <div class="bg-primary/12 ms-auto max-w-[85%] rounded-2xl rounded-br-md px-3 py-2">
      Plan the pasta dinner on Saturday: what's still missing?
    </div>
    <div class="space-y-2">
      <p>
        In <b>{where}</b> 4 of 7 things are open. For a pasta dinner for six these are missing:
      </p>
      <div class="bg-muted/60 space-y-2 rounded-xl p-3">
        <div class="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
          <ListTodo class="size-3.5" /> 3 new tasks in {where}
        </div>
        {#each ['Parmesan', 'Fresh basil', 'Bottle of red wine'] as t (t)}
          <div class="flex items-center gap-2">
            <span class="border-muted-foreground/50 size-4 rounded-full border"></span>{t}
          </div>
        {/each}
        <div class="text-muted-foreground flex items-center gap-1.5 pt-1 text-xs font-medium">
          <CalendarDays class="size-3.5" /> All due Saturday morning
        </div>
        <div class="flex gap-2 pt-1">
          <Button size="sm" onclick={() => (applied = true)}>
            {#if applied}<Check /> Added{:else}<Plus /> Add 3 tasks{/if}
          </Button>
          <Button variant="ghost" size="sm">Change…</Button>
        </div>
      </div>
      <p class="text-muted-foreground text-xs">
        Tools: search, read lists, add and move tasks, plan the week. Each change shows here first
        and can be undone.
      </p>
    </div>
  </div>

  <!-- eslint-disable ensydo-style/arbitrary-values -- the phone's safe area has no token -->
  <footer
    class="shrink-0 space-y-2 px-(--asst-pad-in) pb-3 max-md:pb-[max(12px,env(safe-area-inset-bottom))]"
  >
    <!-- eslint-enable ensydo-style/arbitrary-values -->
    <div class="flex flex-wrap gap-1.5">
      <span class="bg-muted rounded-pill flex items-center gap-1 px-2.5 text-xs leading-6"
        ><ListTodo class="size-3" />{where}</span
      >
      <span class="bg-muted text-muted-foreground rounded-pill px-2.5 text-xs leading-6"
        >+ Today</span
      >
    </div>
    <InputGroup.Root>
      <InputGroup.Textarea rows={1} placeholder={m.assistant_field()} bind:value={text} />
      <InputGroup.Addon align="block-end">
        <span class="flex-1"></span>
        <InputGroup.Button
          size="icon-sm"
          variant="default"
          aria-label={m.assistant_title()}
          disabled={!text.trim()}
          onclick={() => (text = '')}
        >
          <ArrowUp />
        </InputGroup.Button>
      </InputGroup.Addon>
    </InputGroup.Root>
  </footer>
</div>
