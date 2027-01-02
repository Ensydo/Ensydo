<script lang="ts">
  import { tick } from 'svelte';
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Unlink from '@lucide/svelte/icons/unlink';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { copyLink } from '#lib/copy.svelte.js';
  import { IsMobile } from '#lib/hooks/is-mobile.svelte.js';
  import { m } from '#lib/i18n.js';
  import { safeHref } from '#lib/links.js';
  import { tip } from '#lib/tip.js';
  import { menuParts, MenuSheet } from './menu-sheet/index.js';

  /**
   * What a click on a link in text being written (a description, a title) offers, just below the
   * link: open it, copy its address, edit it (its text and address), or take the link away (the
   * text stays). On phones a bottom sheet (sw4ZmM9O): swipe down, the shade and Back close it, and
   * the text gets its cursor back. A link in text that's only shown (a comment, rYyaAoTh): without
   * `onsave` and `onremove`, it offers only to open it and copy its address.
   */
  let {
    href,
    text,
    at,
    hover = false,
    keys = false,
    onopen,
    onsave,
    onremove,
    onclose,
  }: {
    href: string;
    text: string;
    /** The link's box on screen */
    at: DOMRect;
    /** Shown for the mouse resting on the link: goes once it's moved away from both, unless used */
    hover?: boolean;
    /** Opened with a key: the focus goes in. Whoever shows it takes it back to the link. */
    keys?: boolean;
    onopen: () => void;
    /** Left out: the link can't be changed here (a comment), no Edit */
    onsave?: (text: string, href: string) => void;
    /** Left out: no Remove */
    onremove?: () => void;
    onclose: () => void;
  } = $props();

  let editing = $state(false);
  // Starts from the link as it is (a new menu for each link clicked).
  // svelte-ignore state_referenced_locally
  let newText = $state(text);
  // svelte-ignore state_referenced_locally
  let newHref = $state(href);
  const valid = $derived(!!safeHref(newHref.trim()));
  /** The address was just copied: the button says so for a moment */
  let copied = $state(false);
  async function copy() {
    if (!(await copyLink(href))) return;
    copied = true;
    setTimeout(() => (copied = false), 1200);
  }

  let content = $state<HTMLElement | null>(null);
  /** Pressed in: it stays like one opened by a click */
  let used = $state(false);
  $effect(() => {
    if (!hover || used || editing) return;
    let away: ReturnType<typeof setTimeout> | undefined;
    // The link and the gap down to the menu, then the menu.
    const near = (x: number, y: number, r: DOMRect, pad: number) =>
      x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
    const move = (e: PointerEvent) => {
      const over =
        near(e.clientX, e.clientY, at, 8) ||
        (!!content && near(e.clientX, e.clientY, content.getBoundingClientRect(), 8));
      if (over) {
        clearTimeout(away);
        away = undefined;
      } else away ??= setTimeout(onclose, 300);
    };
    document.addEventListener('pointermove', move);
    return () => {
      clearTimeout(away);
      document.removeEventListener('pointermove', move);
    };
  });

  function cancel() {
    editing = false;
    // (Its button goes: by key, the focus is the menu's again.)
    if (keys && !sheet) void tick().then(() => content?.querySelector('a')?.focus());
  }

  function save(e: SubmitEvent) {
    e.preventDefault();
    const url = safeHref(newHref.trim());
    if (!url || !onsave) return;
    if (!sheet) return onsave(newText.trim() || url, url);
    picked = () => onsave(newText.trim() || url, url);
    sheetOpen = false;
  }

  /** Phones: in the app's bottom sheet, not a popover (sw4ZmM9O); not one for a mouse resting */
  const phone = new IsMobile(640);
  // svelte-ignore state_referenced_locally
  const sheet = phone.current && !hover;
  const S = menuParts('sheet');
  let sheetOpen = $state(true);
  /**
   * Done once the sheet has slid away: what was picked (a changed or removed link), or nothing
   * (dismissed: swiped down, the shade, Back).
   */
  let picked: (() => void) | null = null;
  // Where the cursor was in the text when it opened (the sheet takes the focus, and with it the
  // keyboard), so dismissing it puts it back there.
  const cursor = sheet ? caret() : null;
  function caret() {
    const field = document.activeElement;
    const sel = getSelection();
    if (!(field instanceof HTMLElement) || !field.isContentEditable || !sel?.rangeCount)
      return null;
    return { field, range: sel.getRangeAt(0).cloneRange() };
  }
  function setSheetOpen(open: boolean) {
    sheetOpen = open;
    if (open || picked || !cursor?.field.isConnected) return;
    // Before the sheet gives the focus back (it gives none to a field: the keyboard).
    cursor.field.focus({ preventScroll: true });
    const sel = getSelection();
    sel?.removeAllRanges();
    sel?.addRange(cursor.range);
  }
  function closed() {
    const then = picked ?? onclose;
    picked = null;
    then();
  }
</script>

{#snippet editForm(inSheet: boolean)}
  <form class="flex flex-col gap-2 {inSheet ? 'px-3 pb-1' : 'p-1'}" onsubmit={save}>
    <Input
      bind:value={newText}
      aria-label={m.link_text()}
      placeholder={m.link_text()}
      {@attach (el) => {
        if (keys && !inSheet) el.focus({ preventScroll: true });
      }}
    />
    <Input
      bind:value={newHref}
      aria-label={m.format_link_url()}
      placeholder="https://"
      inputmode="url"
      {@attach (el) => {
        // In the sheet: the address to change, with the keyboard up for it.
        if (inSheet) el.focus({ preventScroll: true });
      }}
    />
    <div class="flex justify-end gap-1">
      <Button variant="ghost" size="sm" onclick={cancel}>{m.action_cancel()}</Button>
      <Button type="submit" size="sm" disabled={!valid}>{m.action_save()}</Button>
    </div>
  </form>
{/snippet}

{#if sheet}
  <MenuSheet
    bind:open={() => sheetOpen, setSheetOpen}
    title={text || m.format_link()}
    testid="link-menu"
    onclosed={closed}
  >
    {#if editing}
      {@render editForm(true)}
    {:else}
      <S.Item
        onSelect={() => {
          // Right away, in the tap: a new tab opened later is a blocked popup.
          picked = () => {};
          onopen();
        }}
      >
        <ExternalLink />
        <span class="flex min-w-0 flex-col">
          {m.link_open()}
          <span class="text-muted-foreground truncate text-sm">{href}</span>
        </span>
      </S.Item>
      <S.Item
        onSelect={(e) => {
          e.preventDefault();
          void copy();
        }}
      >
        {#if copied}
          <Check class="text-primary-text" />{m.link_copied()}
        {:else}
          <Copy />{m.link_copy()}
        {/if}
      </S.Item>
      {#if onsave}
        <S.Item
          onSelect={(e) => {
            e.preventDefault();
            editing = true;
          }}
        >
          <Pencil />{m.link_edit()}
        </S.Item>
      {/if}
      {#if onremove}
        <S.Item onSelect={() => (picked = onremove)}>
          <Unlink />{m.link_remove()}
        </S.Item>
      {/if}
    {/if}
  </MenuSheet>
{:else}
  <!-- A popover of bits-ui's, like the card it may be in: in a portal (fixed inside a card that moves,
     it was placed from the card, off screen), and one layer above the card for focus, Escape and
     presses outside. The cursor stays in the text until the menu is used. -->
  <Popover.Root open onOpenChange={(open) => !open && onclose()}>
    <Popover.Content
      customAnchor={{ getBoundingClientRect: () => at }}
      side="bottom"
      align="start"
      sideOffset={6}
      collisionPadding={8}
      onOpenAutoFocus={(e) => keys || e.preventDefault()}
      onCloseAutoFocus={(e) => e.preventDefault()}
      class="w-80 gap-0 p-1.5"
      data-link-menu
      data-testid="link-menu"
      bind:ref={content}
      onpointerdown={() => (used = true)}
    >
      {#if editing}
        {@render editForm(false)}
      {:else}
        <div class="flex items-center gap-0.5">
          <!-- A real link (wf41f1fT): a middle click, Ctrl/⌘ or Shift and the context menu do what
               they do on any link; a plain click opens it as before (a task here, in the app), and
               so does one with Alt (Chrome would download it). -->
          <!-- eslint-disable svelte/no-navigation-without-resolve -- any address, not a route -->
          <a
            {href}
            target="_blank"
            rel="noopener noreferrer"
            class="hover:bg-accent active:bg-accent flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm"
            data-testid="link-menu-open"
            onclick={(e) => {
              if (e.ctrlKey || e.metaKey || e.shiftKey) return;
              e.preventDefault();
              onopen();
            }}
          >
            <ExternalLink class="text-muted-foreground size-4 shrink-0" />
            <span class="sr-only">{m.link_open()}</span>
            <span class="text-primary-text min-w-0 truncate">{href}</span>
          </a>
          <!-- eslint-enable svelte/no-navigation-without-resolve -->
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={copied ? m.link_copied() : m.link_copy()}
            {...tip(m.link_copy())}
            onclick={copy}
          >
            {#if copied}<Check class="text-primary-text" />{:else}<Copy />{/if}
          </Button>
          {#if onsave}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={m.link_edit()}
              {...tip(m.link_edit())}
              onclick={() => (editing = true)}
            >
              <Pencil />
            </Button>
          {/if}
          {#if onremove}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={m.link_remove()}
              {...tip(m.link_remove())}
              onclick={onremove}
            >
              <Unlink />
            </Button>
          {/if}
        </div>
      {/if}
    </Popover.Content>
  </Popover.Root>
{/if}
