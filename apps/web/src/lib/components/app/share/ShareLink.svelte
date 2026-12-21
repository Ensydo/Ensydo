<script lang="ts">
  import { noteUsage } from '#lib/usage-note.js';
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import Eye from '@lucide/svelte/icons/eye';
  import Link2 from '@lucide/svelte/icons/link-2';
  import type { ViewLinkInfo, ViewLinkLayout } from '@ensydo/kernel';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import * as InputGroup from '#lib/components/ui/input-group/index.js';
  import * as Select from '#lib/components/ui/select/index.js';
  import { copyLink } from '#lib/copy.svelte.js';
  import { m } from '#lib/i18n.js';
  import {
    DEFAULT_EXPIRY,
    EXPIRIES,
    expiryLabel,
    onLabel,
    opensLabel,
    type Expiry,
  } from '#lib/link-labels.js';
  import {
    changeExpiry,
    changeLayout,
    createLink,
    hasLink,
    linkInfo,
    linkLayout,
    linkUrl,
    turnOff,
  } from '#lib/view-link.js';
  import { cn } from '#lib/utils.js';

  /**
   * "Anyone with the link" in the share dialog (task 1i6f9mqd, the approved mockup): a list's
   * live read-only link (core view-links.ts). Off: what that means, and for the owner Create
   * link, which asks how long it works first (In 30 days chosen). On: when it expires, and for
   * the owner the link with Copy, how often it was opened, Change… (the expiry) and Turn off
   * link, which asks first: it rotates the list's key. Editors only see whether there's one.
   * The owner also picks how the link shows the list, List or Board (as they see it now, at
   * first), and can change it while it's on.
   */
  let {
    listId,
    name,
    owner,
    others,
    layout: shownLayout,
    phone = false,
  }: {
    listId: string;
    /** The list's name, for the turn-off question */
    name: string;
    owner: boolean;
    /** The other people in the list, named, for the turn-off question ("… get the new key") */
    others: string[];
    /** How the owner sees the list on this device: what a new link shows, until picked */
    layout: ViewLinkLayout;
    phone?: boolean;
  } = $props();

  let info = $state<ViewLinkInfo | null>(null);
  let url = $state<string | null>(null);
  let loaded = $state(false);
  /** Create link asked: the options, before it's made */
  let creating = $state(false);
  let expiry = $state<Expiry>(DEFAULT_EXPIRY);
  /** Picked for the link (kept with it), else as the owner sees the list */
  let picked = $state<ViewLinkLayout | null>(null);
  const layout = $derived(picked ?? shownLayout);
  const LAYOUTS: ViewLinkLayout[] = ['list', 'board'];
  const layoutLabel = (l: ViewLinkLayout) => (l === 'board' ? m.layout_board() : m.layout_list());
  let busy = $state(false);
  let error = $state<string | null>(null);
  let copied = $state(false);
  let asking = $state(false);

  async function load() {
    try {
      info = owner || hasLink(listId) ? await linkInfo(listId) : null;
      url = info && owner ? await linkUrl(listId) : null;
      picked = info && owner ? await linkLayout(listId) : null;
    } catch {
      // Offline, or a list not on the server yet: as the last pull said.
      info = null;
    } finally {
      loaded = true;
    }
  }
  $effect(() => {
    void listId;
    void load();
  });

  /** On for editors too, by the last pull's word, before (or without) the server's answer */
  const on = $derived(!!info || (!loaded && hasLink(listId)));

  async function copy(link = url) {
    if (!link) return;
    copied = await copyLink(link);
    if (copied) setTimeout(() => (copied = false), 2000);
  }

  async function create() {
    busy = true;
    error = null;
    try {
      url = await createLink(listId, expiry, layout);
      picked = layout;
      creating = false;
      noteUsage('list_shared');
      // Copied right away: what Create link is for.
      void copy(url);
      info = await linkInfo(listId).catch(() => info);
    } catch {
      error = m.settings_offline();
    } finally {
      busy = false;
    }
  }

  async function change(e: Expiry) {
    busy = true;
    error = null;
    try {
      await changeExpiry(listId, e);
      info = await linkInfo(listId);
    } catch {
      error = m.settings_offline();
    } finally {
      busy = false;
    }
  }

  async function relayout(l: ViewLinkLayout) {
    if (l === layout && picked) return;
    const before = picked;
    picked = l;
    busy = true;
    error = null;
    try {
      await changeLayout(listId, l);
    } catch {
      picked = before;
      error = m.settings_offline();
    } finally {
      busy = false;
    }
  }

  async function off() {
    busy = true;
    error = null;
    try {
      await turnOff(listId);
      info = null;
      url = null;
    } catch {
      error = m.settings_offline();
      await load();
    } finally {
      busy = false;
    }
  }

  const field = $derived(phone ? 'h-11 rounded-xl' : 'h-9');
  const action = $derived(phone ? 'h-10 px-3 text-sm' : undefined);
</script>

{#snippet layoutPick(onpick: (l: ViewLinkLayout) => void)}
  <div class="flex items-center justify-between gap-3 text-sm">
    <span class="text-muted-foreground">{m.sharelink_shows_as()}</span>
    <Select.Root type="single" value={layout} onValueChange={(v) => onpick(v as ViewLinkLayout)}>
      <Select.Trigger
        class="bg-foreground/6 hover:bg-foreground/10 min-w-36 border-0 text-sm shadow-none"
        aria-label={m.sharelink_shows_as()}
        disabled={busy}
        data-testid="share-link-layout"
      >
        {layoutLabel(layout)}
      </Select.Trigger>
      <Select.Content>
        {#each LAYOUTS as l (l)}
          <Select.Item value={l} label={layoutLabel(l)}>{layoutLabel(l)}</Select.Item>
        {/each}
      </Select.Content>
    </Select.Root>
  </div>
{/snippet}

<section class="flex flex-col gap-3 border-t pt-3" data-testid="share-link">
  <div class="flex items-center gap-3">
    <span
      class={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-full',
        on ? 'bg-selection text-foreground' : 'bg-muted text-muted-foreground',
      )}
    >
      <Link2 class="size-4" />
    </span>
    <span class="min-w-0 flex-1">
      <span class="block text-sm">{m.sharelink_anyone()}</span>
      <span class="text-muted-foreground block text-xs" data-testid="share-link-state"
        >{on && info ? onLabel(info) : on ? m.sharelink_view_only() : m.sharelink_off()}</span
      >
    </span>
    {#if owner && !on && !creating}
      <Button
        variant="outline"
        size="sm"
        class={action}
        disabled={busy}
        onclick={() => (creating = true)}
        data-testid="share-link-start">{m.sharelink_create()}</Button
      >
    {/if}
  </div>

  {#if owner && creating && !on}
    <div class="flex flex-col gap-3 rounded-lg border p-3" data-testid="share-link-options">
      <div class="flex items-center justify-between gap-3 text-sm">
        <span class="text-muted-foreground">{m.sharelink_access()}</span>
        <span class="flex items-center gap-1.5"
          ><Eye class="text-muted-foreground size-4" />{m.sharelink_view_only()}</span
        >
      </div>
      <div class="flex items-center justify-between gap-3 text-sm">
        <span class="text-muted-foreground">{m.sharelink_expires()}</span>
        <Select.Root type="single" value={expiry} onValueChange={(v) => (expiry = v as Expiry)}>
          <Select.Trigger
            class="bg-foreground/6 hover:bg-foreground/10 min-w-36 border-0 text-sm shadow-none"
            aria-label={m.sharelink_expires()}
            data-testid="share-link-expiry"
          >
            {expiryLabel(expiry)}
          </Select.Trigger>
          <Select.Content>
            {#each EXPIRIES as e (e)}
              <Select.Item value={e} label={expiryLabel(e)}>{expiryLabel(e)}</Select.Item>
            {/each}
          </Select.Content>
        </Select.Root>
      </div>
      {@render layoutPick((l) => (picked = l))}
      <Button
        class={phone ? 'rounded-xl text-base' : undefined}
        disabled={busy}
        onclick={() => void create()}
        data-testid="share-link-create">{m.sharelink_create()}</Button
      >
      <p class="text-muted-foreground text-xs">{m.sharelink_needs_connection()}</p>
    </div>
  {/if}

  {#if on && owner && url}
    <InputGroup.Root class={field}>
      <InputGroup.Input
        class={cn('text-muted-foreground', phone ? 'text-base' : 'text-sm')}
        readonly
        value={url}
        aria-label={m.sharelink_field()}
        data-testid="share-link-url"
        onfocus={(e) => (e.currentTarget as HTMLInputElement).select()}
      />
      <InputGroup.Addon align="inline-end">
        <InputGroup.Button
          variant="default"
          size="sm"
          class={cn('rounded-md px-3', phone && 'h-8 rounded-lg')}
          onclick={() => void copy()}
          data-testid="share-link-copy"
        >
          {#if copied}<Check />{m.sharelink_copied()}{:else}<Copy />{m.sharelink_copy()}{/if}
        </InputGroup.Button>
      </InputGroup.Addon>
    </InputGroup.Root>
    {#if copied}<span class="sr-only" role="status">{m.sharelink_copied()}</span>{/if}
    {@render layoutPick((l) => void relayout(l))}
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span class="text-muted-foreground flex-1 text-xs" data-testid="share-link-opens"
        >{info ? opensLabel(info) : ''}</span
      >
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button
              {...props}
              variant="ghost"
              size="sm"
              class={cn('text-muted-foreground', action)}
              disabled={busy}
              aria-label={m.sharelink_change_label()}
              data-testid="share-link-change">{m.sharelink_change()}</Button
            >
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          {#each EXPIRIES as e (e)}
            <DropdownMenu.Item onSelect={() => void change(e)}>{expiryLabel(e)}</DropdownMenu.Item>
          {/each}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      <Button
        variant="ghost"
        size="sm"
        class={cn('text-destructive hover:text-destructive', action)}
        disabled={busy}
        onclick={() => (asking = true)}
        data-testid="share-link-off">{m.sharelink_turn_off()}</Button
      >
    </div>
  {:else if on && !owner}
    <p class="text-muted-foreground text-xs">{m.sharelink_owner_only()}</p>
  {/if}
  {#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
</section>

<AlertDialog.Root open={asking} onOpenChange={(o) => !o && (asking = false)}>
  <AlertDialog.Content data-testid="share-link-off-dialog">
    <AlertDialog.Header>
      <AlertDialog.Title>{m.sharelink_off_title()}</AlertDialog.Title>
      <AlertDialog.Description class="flex flex-col gap-2">
        <span>{m.sharelink_off_desc()}</span>
        <span
          >{m.sharelink_off_rekey({ name })}{#if others.length}{` ${m.sharelink_off_members({
              members: others.join(', '),
            })}`}{/if}</span
        >
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action
        class="bg-destructive hover:bg-destructive/90 text-white"
        onclick={() => {
          asking = false;
          void off();
        }}
        data-testid="share-link-off-confirm">{m.sharelink_off_confirm()}</AlertDialog.Action
      >
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
