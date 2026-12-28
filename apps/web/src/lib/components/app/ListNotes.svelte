<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import type { Editor } from '@tiptap/core';
  import MarkdownEditor from './LazyMarkdownEditor.svelte';
  import { m } from '#lib/i18n.js';
  import { mergeTyped } from '@ensydo/kernel';

  /** The notes under a list's title: Markdown, edited in place, saved while typing. */
  let {
    value,
    onsave,
    merges = false,
    hideEmpty = false,
  }: {
    value: string;
    /** `was`: the text it was typed over */
    onsave: (markdown: string, was: string) => void;
    /** What's saved is merged with what came in while it was typed (a list's), not written over it */
    merges?: boolean;
    /** Phones: no line at all while empty (the list menu adds notes) */
    hideEmpty?: boolean;
  } = $props();

  const SAVE_DELAY_MS = 300;

  let text = $state(untrack(() => value));
  let focused = $state(false);
  /** Opened from the menu: shown even while empty */
  let shown = $state(false);
  let editor = $state.raw<Editor | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;
  /** The text the field's was typed over, and the newest there is (as task-detail/edit-buffer) */
  let base = untrack(() => value);
  let known = base;

  // Changed elsewhere: show it, unless it's being typed in (then, where it merges, once the field is left).
  $effect(() => {
    const next = value;
    untrack(() => {
      known = next;
      if (!focused && !pending) text = base = next;
    });
  });

  function flush() {
    clearTimeout(timer);
    if (!pending) return;
    pending = false;
    const was = base;
    known = merges ? mergeTyped(known, was, text) : text;
    base = text;
    onsave(text, was);
  }
  onDestroy(flush);

  /** Puts the cursor in the notes (from the list menu). */
  export async function focus() {
    shown = true;
    await tick();
    for (let i = 0; i < 20 && !editor; i++) await new Promise((r) => setTimeout(r, 50));
    editor?.commands.focus('end');
  }

  let box = $state<HTMLElement | null>(null);
  // A tap outside takes the cursor out (a touch screen leaves it in the field when something that
  // can't be focused is tapped; a click on a desktop does it by itself).
  $effect(() => {
    if (!focused || !box) return;
    const outside = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      if (e.target instanceof Node && box!.contains(e.target)) return;
      editor?.commands.blur();
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  });

  const empty = $derived(!text.trim());
  /** Phones, empty: no editor at all until the list menu asks for it (it took ~10–25 ms to build
   * on every switch of lists, rSjV8LNi) */
  const hidden = $derived(hideEmpty && empty && !focused && !shown);
</script>

<!-- Always takes its room (one line, even empty), unless `hideEmpty`. While empty, the placeholder
     shows on hover of the header or when focused on desktop, and always on touch screens. -->
<div
  class={[
    'text-muted-foreground mt-0.5',
    hidden && 'hidden',
    empty &&
      !focused &&
      !shown &&
      'pointer-fine:[&_p.is-editor-empty::before]:opacity-0 pointer-fine:focus-within:[&_p.is-editor-empty::before]:opacity-100 pointer-fine:hover:[&_p.is-editor-empty::before]:opacity-100 [&_p.is-editor-empty::before]:transition-opacity [&_p.is-editor-empty::before]:duration-(--motion-fade)',
  ]}
  data-testid="list-notes"
  bind:this={box}
>
  {#if !hidden}
    <MarkdownEditor
      bind:editor
      later={empty}
      class="min-h-6"
      value={text}
      placeholder={m.list_notes_placeholder()}
      label={m.list_notes()}
      onchange={(md) => {
        text = md;
        pending = true;
        clearTimeout(timer);
        timer = setTimeout(flush, SAVE_DELAY_MS);
      }}
      onfocus={() => (focused = true)}
      onblur={() => {
        flush();
        // Right after (a blur can come mid-update, see MarkdownEditor).
        queueMicrotask(() => {
          focused = false;
          shown = false;
          if (merges && !pending) text = base = known;
        });
      }}
    />
  {/if}
</div>
