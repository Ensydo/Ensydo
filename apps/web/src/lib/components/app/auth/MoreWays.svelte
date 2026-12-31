<script lang="ts">
  import { Separator } from '#lib/components/ui/separator/index.js';
  import type { Component } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { m } from '#lib/i18n.js';
  import { afterClose } from '#lib/back.svelte.js';
  import SheetMenu from '../SheetMenu.svelte';
  import AuthButton from './AuthButton.svelte';
  import { PHONE } from '#lib/breakpoints.js';

  export interface Way {
    icon: Component<{ class?: string }>;
    /** Its name in the list ("Passkey") */
    label: string;
    /** On a button of its own, when it's the only other way ("Log in with a passkey") */
    alone: string;
    /** One line on what it is */
    desc: string;
    onclick: () => void;
    testid?: string;
  }

  /**
   * The less common ways (a passkey, the browser, another server) behind one
   * quiet button: a bottom sheet on phones, unfolded in the card on wider screens. One way alone
   * is shown as itself.
   */
  let {
    label,
    ways,
    disabled = false,
    open = $bindable(false),
  }: { label: string; ways: Way[]; disabled?: boolean; open?: boolean } = $props();

  const phone = new MediaQuery(PHONE, false);

  /**
   * From the phone's sheet: once its Back has left the sheet's history entry. That Back comes a
   * task after closing, and cancelled a page load a way started meanwhile: the tap did nothing
   * (dbRFkAKM).
   */
  function pick(w: Way) {
    open = false;
    void afterClose(w.onclick);
  }
</script>

{#if ways.length === 1}
  {#each ways as w (w.label)}
    <AuthButton variant="outline" {disabled} onclick={w.onclick} data-testid={w.testid}>
      <w.icon />{w.alone}
    </AuthButton>
  {/each}
{:else if ways.length}
  {#if open && !phone.current}
    <div class="flex flex-col gap-2" data-testid="more-ways">
      <div class="text-muted-foreground flex items-center gap-3 py-1 text-xs">
        <Separator decorative class="flex-1" />{m.login_or()}<Separator decorative class="flex-1" />
      </div>
      {#each ways as w (w.label)}
        <AuthButton
          variant="outline"
          class="justify-start gap-3 px-3"
          {disabled}
          onclick={w.onclick}
          data-testid={w.testid}
        >
          <w.icon />
          <span class="flex-1 text-left">{w.label}</span>
          <span class="text-muted-foreground truncate text-xs font-normal">{w.desc}</span>
        </AuthButton>
      {/each}
    </div>
    <AuthButton variant="ghost" onclick={() => (open = false)}>{m.auth_fewer_ways()}</AuthButton>
  {:else}
    <AuthButton
      variant="ghost"
      {disabled}
      onclick={() => (open = true)}
      data-testid="more-ways-open">{label}</AuthButton
    >
  {/if}
  {#if phone.current}
    <SheetMenu bind:open title={label} testid="more-ways" sheet>
      {#each ways as w (w.label)}
        <button
          type="button"
          class="active:bg-accent hover:bg-muted focus-visible:bg-muted flex min-h-16 w-full items-center gap-4 rounded-2xl px-3 py-2 text-left outline-none disabled:opacity-50"
          {disabled}
          onclick={() => pick(w)}
          data-testid={w.testid}
        >
          <span class="bg-muted grid size-10 shrink-0 place-items-center rounded-full"
            ><w.icon class="size-5" /></span
          >
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="font-medium">{w.label}</span>
            <span class="text-muted-foreground text-sm">{w.desc}</span>
          </span>
          <ChevronRight class="text-muted-foreground size-5" />
        </button>
      {/each}
    </SheetMenu>
  {/if}
{/if}
