<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { m } from '#lib/i18n.js';
  import { openLink } from '#lib/open.js';
  import { DESCRIPTION_MAX, oneLine } from '#lib/routine-description.js';
  import { descriptionHtml } from '#lib/routine-description-html.js';
  import { cn } from '#lib/utils.js';

  /**
   * A routine's description (PPEBEJPI): one line of Markdown. In the details (`onsave`) a tap types
   * it in place (Enter or leaving keeps, Escape cancels) and a link in it opens instead; on cards
   * and table rows only shown, a grey line, links not followed (the whole card opens the details).
   */
  let {
    text,
    editing = $bindable(false),
    onsave,
    class: className = '',
  }: {
    text: string;
    /** Being typed (the details' ⋯ Add description starts it too) */
    editing?: boolean;
    /** The details: where it's edited (`was`: the text it was typed over) */
    onsave?: (text: string, was: string) => void;
    class?: string;
  } = $props();

  let input = $state<HTMLInputElement | null>(null);
  let draft = $state('');
  let opened = '';

  // (Derived: the details' binding is read again with every synced change of the routine.)
  const typing = $derived(editing);
  $effect(() => {
    if (!typing) return;
    // As it was when typing started: a synced change doesn't replace what's being typed
    draft = opened = untrack(() => text);
    void tick().then(() => input?.focus());
  });

  function done(keep: boolean) {
    if (!editing) return;
    editing = false;
    const next = oneLine(draft);
    if (keep && next !== oneLine(opened) && next !== text) onsave?.(next, opened);
  }

  function click(e: MouseEvent) {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
    if (a) {
      // The app's way to a link: a task's here, others in a new tab or the system's browser
      e.preventDefault();
      void openLink(a.href);
      return;
    }
    if (onsave) editing = true;
  }
</script>

{#if editing}
  <input
    bind:this={input}
    bind:value={draft}
    class={cn(
      'placeholder:text-muted-foreground/60 text-foreground rounded-control -mx-1 w-[calc(100%+0.5rem)] bg-current/6 px-1 py-0.5 text-sm outline-none',
      className,
    )}
    placeholder={m.habit_description_add()}
    aria-label={m.view_description()}
    enterkeyhint="done"
    maxlength={DESCRIPTION_MAX}
    data-testid="routine-description-input"
    onkeydown={(e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        done(true);
      } else if (e.key === 'Escape') {
        // Only the typing ends, not the details
        e.stopPropagation();
        e.preventDefault();
        done(false);
      }
    }}
    onblur={() => done(true)}
  />
{:else if text}
  {#if onsave}
    <!-- Keyboard: the ⋯ menu's Edit routine has the field too -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
    <p
      class={cn(
        'routine-description text-muted-foreground min-w-0 cursor-text text-sm break-words',
        className,
      )}
      data-testid="routine-description"
      onclick={click}
    >
      <!-- eslint-disable-next-line svelte/no-at-html-tags -- descriptionHtml escapes everything -->
      {@html descriptionHtml(text)}
    </p>
  {:else}
    <span
      class={cn('routine-description text-muted-foreground min-w-0 truncate', className)}
      data-testid="routine-description"
    >
      <!-- eslint-disable-next-line svelte/no-at-html-tags -- descriptionHtml escapes everything -->
      {@html descriptionHtml(text, false)}
    </span>
  {/if}
{/if}

<style>
  .routine-description :global(a) {
    text-decoration: underline;
    text-underline-offset: 2px;
    text-decoration-color: color-mix(in oklab, currentColor 40%, transparent);
  }
  .routine-description :global(a[href]) {
    color: var(--color-foreground);
  }
  .routine-description :global(code) {
    font-size: 0.9em;
    padding: 0 0.25em;
    border-radius: var(--radius-control);
    background: color-mix(in oklab, currentColor 10%, transparent);
  }
</style>
