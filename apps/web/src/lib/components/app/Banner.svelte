<script lang="ts">
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import X from '@lucide/svelte/icons/x';
  import type { Component, Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';

  /**
   * Every banner in the app, one design (bJcSv1Do: "all banners (including
   * nudges, offers) should use island"): the islands' material, its tone only in the icon's disc
   * (a problem red, an offer or an invitation the accent), the words, then its buttons (under the
   * words on phones, which keeps their width) and a ×.
   */
  let {
    tone = 'problem',
    icon,
    lead,
    title,
    detail,
    actions,
    children,
    onclose,
    titleTestid = 'banner-title',
    class: className = '',
    ...rest
  }: {
    /** `problem`: something didn't work and needs the user; `offer`: a suggestion, a nudge */
    tone?: 'problem' | 'offer';
    /** The disc's icon (a problem's is a warning sign) */
    icon?: Component;
    /** Instead of the disc: something of its own as tall (an avatar) */
    lead?: Snippet;
    title: string;
    detail?: string | null;
    /** Its buttons */
    actions?: Snippet;
    /** More under the words (a field) */
    children?: Snippet;
    /** Its ×; none without */
    onclose?: () => void;
    /** The title's test ID */
    titleTestid?: string;
    class?: string;
  } & HTMLAttributes<HTMLDivElement> = $props();
  const Icon = $derived(icon ?? TriangleAlert);
</script>

<div
  {...rest}
  class={cn(
    'island-surface text-foreground flex items-start gap-3 rounded-sheet py-2.5 ps-2.5 pe-1.5 text-sm max-sm:text-row',
    !onclose && 'pe-3',
    className,
  )}
  data-tone={tone}
>
  {#if lead}
    {@render lead()}
  {:else}
    <span
      class={cn(
        'island-disc size-control',
        tone === 'problem' ? 'text-destructive' : 'text-primary-text',
      )}
    >
      <Icon class="size-4.5" aria-hidden="true" />
    </span>
  {/if}
  <div class="flex min-w-0 flex-1 flex-col gap-2">
    <div class="flex min-w-0 flex-1 gap-3 max-sm:flex-col max-sm:items-start max-sm:gap-2">
      <div class="min-w-0 flex-1 pt-1.5 max-sm:pt-2">
        <span class="font-semibold text-pretty" data-testid={titleTestid}>{title}</span>
        {#if detail}<span class="text-muted-foreground"> {detail}</span>{/if}
      </div>
      {#if actions}
        <div class="flex shrink-0 flex-wrap items-center gap-2 sm:pt-0.5 max-sm:mb-0.5">
          {@render actions()}
        </div>
      {/if}
    </div>
    {@render children?.()}
  </div>
  {#if onclose}
    <Button
      size="icon-sm"
      class="text-muted-foreground mt-0.5"
      variant="ghost"
      aria-label={m.notice_close()}
      onclick={onclose}
    >
      <X />
    </Button>
  {/if}
</div>
