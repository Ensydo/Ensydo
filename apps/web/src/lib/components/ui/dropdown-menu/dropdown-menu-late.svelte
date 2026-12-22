<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import Root from './dropdown-menu.svelte';
  import Trigger from './dropdown-menu-trigger.svelte';
  import Content from './dropdown-menu-content.svelte';
  import LateProps from './dropdown-menu-late-props.svelte';

  /**
   * A dropdown menu for a button there are many of (one per section heading): only the button is
   * built with the page, the menu once the pointer or the focus comes to it, before a press can.
   * The button stays the same element: it takes over the trigger's props then, so opening, keys
   * and focus are bits-ui's as in any menu (U8iSXCDI: a menu per section was built in the tap
   * that switched lists).
   */
  let {
    button,
    children,
    align = 'start',
  }: {
    /** The button: spread the props on it */
    button: Snippet<[{ props: Record<string, unknown> }]>;
    /** The menu's items */
    children: Snippet;
    align?: 'start' | 'center' | 'end';
  } = $props();

  let built = $state(false);
  let open = $state(false);
  const build = () => (built = true);
  const before = {
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    'data-state': 'closed',
    onpointerenter: build,
    onfocus: build,
    // A click no pointer or focus came before (a screen reader's, a script's)
    onclick: async () => {
      build();
      await tick();
      open = true;
    },
  };
  let attrs = $state.raw<Record<string, unknown>>(before);
</script>

{@render button({ props: attrs })}
{#if built}
  <Root bind:open>
    <Trigger>
      {#snippet child({ props: trigger })}
        <LateProps props={trigger} give={(p) => (attrs = p)} />
      {/snippet}
    </Trigger>
    <Content {align}>{@render children()}</Content>
  </Root>
{/if}
