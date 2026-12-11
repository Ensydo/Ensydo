<script lang="ts">
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import { closeOnBack } from '#lib/back.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import type { Box } from '#lib/feedback-screenshot.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';

  /**
   * Send feedback's screenshot, big, to black out what shouldn't be sent: a drag draws a black
   * box over it. Undo takes the last box away; Done hands the boxes back, Cancel (or Escape)
   * leaves the screenshot as it was. Only the blacked-out copy is ever sent.
   */
  let {
    source,
    boxes: start = [],
    phone,
    busy = false,
    showText,
    onshowtext,
    ondone,
    oncancel,
  }: {
    /** The screenshot as taken or picked, nothing blacked out */
    source: Blob;
    boxes?: readonly Box[];
    phone: boolean;
    /** Done was tapped and the blacked-out copy is being made */
    busy?: boolean;
    /** Taken here: whether the words of lists and tasks show (else no switch) */
    showText?: boolean;
    onshowtext?: (on: boolean) => void;
    ondone: (boxes: Box[]) => void;
    oncancel: () => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  let boxes = $state<Box[]>([...start]);
  let draft = $state<Box | null>(null);
  let natural = $state<{ w: number; h: number } | null>(null);
  let roomW = $state(0);
  /** The most height the picture can have: the sheet's or dialog's own limit less the rest in it */
  let roomH = $state(0);
  let room = $state<HTMLElement | null>(null);
  let frame = $state<HTMLElement | null>(null);
  /** Where the drawing pointer went down; only that pointer draws */
  let from: { x: number; y: number; id: number } | null = null;

  // The other copy (Show my text) is the same size: the boxes stay where they are.
  const url = $derived(URL.createObjectURL(source));
  $effect(() => {
    const shown = url;
    return () => URL.revokeObjectURL(shown);
  });

  /** The picture as big as the room allows, never bigger than it is */
  const size = $derived.by(() => {
    if (!natural || !roomW || !roomH) return null;
    const scale = Math.min(1, roomW / natural.w, roomH / natural.h);
    return { w: Math.floor(natural.w * scale), h: Math.floor(natural.h * scale) };
  });

  // The sheet or dialog is as tall as what's in it, up to its limit: the picture takes the width
  // and as much of that height as it needs, with no empty band above or below it.
  function measure() {
    const sheet = room?.closest<HTMLElement>('[role="dialog"]');
    if (!sheet || !room) return;
    const most = parseFloat(getComputedStyle(sheet).maxHeight);
    const rest = sheet.getBoundingClientRect().height - room.getBoundingClientRect().height;
    if (most > rest) roomH = most - rest;
  }
  $effect(() => {
    void roomW;
    measure();
  });

  /** Where a pointer is, in the picture's pixels, kept inside it */
  function at(e: PointerEvent) {
    const r = frame!.getBoundingClientRect();
    const k = natural!.w / r.width;
    return {
      x: Math.min(natural!.w, Math.max(0, (e.clientX - r.left) * k)),
      y: Math.min(natural!.h, Math.max(0, (e.clientY - r.top) * k)),
    };
  }

  function down(e: PointerEvent) {
    if (!natural || busy || from || e.button !== 0) return;
    e.preventDefault();
    frame!.setPointerCapture(e.pointerId);
    const p = at(e);
    from = { ...p, id: e.pointerId };
    draft = { ...p, w: 0, h: 0 };
  }

  function move(e: PointerEvent) {
    if (from?.id !== e.pointerId) return;
    const p = at(e);
    draft = {
      x: Math.min(from.x, p.x),
      y: Math.min(from.y, p.y),
      w: Math.abs(p.x - from.x),
      h: Math.abs(p.y - from.y),
    };
  }

  function up(e: PointerEvent) {
    if (from?.id !== e.pointerId) return;
    from = null;
    // A tap, a slip of a few screen pixels or a cancelled gesture draws nothing.
    const min = (4 * natural!.w) / (size?.w ?? natural!.w);
    if (e.type === 'pointerup' && draft && draft.w >= min && draft.h >= min) boxes.push(draft);
    draft = null;
  }

  // Phones: Back goes back to the form first, like Escape, not out of the sheet.
  closeOnBack(
    () => true,
    () => !busy && oncancel(),
  );

  /**
   * Escape goes back to the form, wherever the focus is (it drops to the page when Undo turns
   * off): caught before the dialog's and the phone sheet's own Escape, which would close it.
   */
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    if (!busy) oncancel();
  }

  // Solid black, as `redacted` paints it into the picture (not a theme colour).
  const pct = (b: Box) =>
    `left:${(b.x / natural!.w) * 100}%;top:${(b.y / natural!.h) * 100}%;` +
    `width:${(b.w / natural!.w) * 100}%;height:${(b.h / natural!.h) * 100}%`;
</script>

<svelte:document onkeydowncapture={onkeydown} />
<svelte:window onresize={measure} />

<div
  class={cn(
    'flex flex-col gap-3 outline-none',
    // The phone's sheet is as tall as what's in it: this gives it the height.
    phone ? 'px-4 pt-1 pb-4' : 'min-h-0',
  )}
  role="group"
  aria-label={m.feedback_redact()}
  tabindex="-1"
  {@attach (el) => el.focus()}
  data-sheet-no-drag
  data-testid="feedback-redact"
>
  {#if phone}<h2 class="text-base font-medium">{m.feedback_redact()}</h2>{/if}
  <p class="text-muted-foreground text-meta">
    {showText === false ? m.feedback_redact_hint_greyed() : m.feedback_redact_hint()}
  </p>
  {#if showText !== undefined}
    <div class="flex items-center justify-between gap-3">
      <Label for="feedback-show-text" class={phone ? 'text-row' : ''}
        >{m.feedback_show_text()}</Label
      >
      <Switch
        id="feedback-show-text"
        bind:checked={() => !!showText, (on) => onshowtext?.(on)}
        disabled={busy}
        data-testid="feedback-show-text"
      />
    </div>
  {/if}
  <div
    bind:this={room}
    class="grid place-items-center"
    style:height={size ? `${size.h}px` : '0'}
    bind:clientWidth={roomW}
  >
    <div
      bind:this={frame}
      class={cn(
        'ring-outline rounded-control relative cursor-crosshair touch-none overflow-hidden ring-1 select-none',
        !size && 'invisible',
      )}
      style:width={size ? `${size.w}px` : '0'}
      style:height={size ? `${size.h}px` : '0'}
      role="application"
      aria-label={m.feedback_redact_hint()}
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      data-testid="feedback-redact-frame"
    >
      <img
        src={url}
        alt={m.feedback_screenshot()}
        class="pointer-events-none size-full"
        draggable="false"
        onload={(e) => {
          const img = e.currentTarget as HTMLImageElement;
          natural = { w: img.naturalWidth, h: img.naturalHeight };
        }}
      />
      {#if natural}
        {#each boxes as b, i (i)}
          <div
            class="absolute"
            style="{pct(b)};background:#000"
            data-testid="feedback-redact-box"
          ></div>
        {/each}
        {#if draft}
          <div class="absolute" style="{pct(draft)};background:rgb(0 0 0/0.8)"></div>
        {/if}
      {/if}
    </div>
  </div>
  <div class="flex items-center gap-3">
    <Button
      variant="ghost"
      disabled={!boxes.length || busy}
      data-testid="feedback-redact-undo"
      onclick={() => boxes.pop()}><Undo2 />{m.action_undo()}</Button
    >
    <span class="flex-1"></span>
    <Button variant="ghost" disabled={busy} data-testid="feedback-redact-cancel" onclick={oncancel}
      >{m.action_cancel()}</Button
    >
    <Button
      disabled={busy}
      data-testid="feedback-redact-done"
      onclick={() => ondone($state.snapshot(boxes))}>{m.action_done()}</Button
    >
  </div>
</div>
