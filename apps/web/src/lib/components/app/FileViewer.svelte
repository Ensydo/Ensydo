<script lang="ts" module>
  /** Its buttons' look, shared with the pictures' viewer: loaded on first open, not with the app's
      start (start-budget.json) */
  let css: Promise<unknown> | undefined;
  const viewerCss = () => (css ??= import('#lib/viewer.css'));
</script>

<script lang="ts">
  import { Dialog as DialogPrimitive } from 'bits-ui';
  import Download from '@lucide/svelte/icons/download';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Share2 from '@lucide/svelte/icons/share-2';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import ZoomIn from '@lucide/svelte/icons/zoom-in';
  import ZoomOut from '@lucide/svelte/icons/zoom-out';
  import { backCloses, closeOnBack } from '#lib/back.svelte.js';
  import { holdDarkBars } from '#lib/dark-bars.js';
  import { isPdf, type Attachment } from '#lib/attachments.js';
  import { kindOf } from '#lib/attachment-kind.js';
  import { m } from '#lib/i18n.js';
  import { touchOnly } from '#lib/pointer.js';
  import { tip } from '#lib/tip.js';
  import { motionIn, motionOut, preset, type Preset } from '#lib/motion/runtime/transitions.js';
  import { play } from '#lib/motion/runtime/play.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import { reducedMotion } from '#lib/motion.svelte.js';
  import { letGoSpeed, settleSheet, track, type DragSamples } from '#lib/sheet.js';
  import PdfPages from './PdfPages.svelte';

  /**
   * A PDF, a video or a text file full screen, like the pictures' viewer (lib/viewer.ts): black,
   * with the name and close at the top, and share, download and remove there too with a mouse, on
   * a row at the bottom with large icons on a touch screen (5flV9Rrl). PDFs are drawn by pdf.js
   * (PdfPages), videos play in the browser's own player, texts (JSON, a log, Markdown) show as
   * they are, JSON indented (vTZ504EZ). Back, Escape and a swipe up or down close only this,
   * not what's underneath (a PDF's pages: from its first page down, or its last up).
   * `blob` is the decrypted file, null while it's on its way, undefined when it failed.
   */
  let {
    file,
    blob,
    onclose,
    onshare,
    ondownload,
    onremove,
  }: {
    file: Attachment;
    blob: Blob | null | undefined;
    onclose: () => void;
    /** Hands it to another app (where files can be shared) */
    onshare?: () => void;
    ondownload: () => void;
    onremove?: () => void;
  } = $props();

  let open = $state(true);
  let failed = $state(false);
  let zoom = $state(1);
  let page = $state(1);
  let pages = $state(0);
  let pdf = $state<ReturnType<typeof PdfPages>>();

  const pdfFile = $derived(isPdf(file));
  const textFile = $derived(kindOf(file) === 'text');
  const url = $derived(blob && !pdfFile && !textFile ? URL.createObjectURL(blob) : null);
  /** A text file's text, null while it's read */
  let text = $state<string | null>(null);
  $effect(() => {
    text = null;
    if (!blob || !textFile) return;
    let gone = false;
    blob.text().then(
      (t) => !gone && (text = readable(t)),
      () => !gone && (failed = true),
    );
    return () => void (gone = true);
  });

  /** JSON on one line is hard to read: indented, as long as it is JSON (and not too big to do) */
  function readable(t: string) {
    if (t.length > 200_000) return t;
    if (!/json$/.test(file.type) && !/\.json$/i.test(file.name)) return t;
    try {
      return JSON.stringify(JSON.parse(t), null, 2);
    } catch {
      return t;
    }
  }
  $effect(() => {
    const u = url;
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  });

  /** Like the pictures' viewer's buttons (lib/viewer.css `.viewer-button`: size, icon, stroke) */
  const button =
    'viewer-button flex shrink-0 items-center justify-center rounded-full opacity-85 hover:bg-white/10 hover:opacity-100 focus-ring-inset [--focus-color:white] disabled:pointer-events-none disabled:opacity-35';

  /* A photo viewer is black, not a scrim, only slightly see-through (lib/viewer.ts
     VIEWER_BG_OPACITY, ai1LgnJx): no token for that */
  // eslint-disable-next-line ensydo-style/tokens -- black at PhotoSwipe's viewer's opacity
  const viewerBg = 'bg-black/90';
  /** It fades in and out as a dialog does (`pop`'s times), without its scale */
  const FADE: Preset = preset('scrim');

  function close() {
    open = false;
    onclose();
  }

  /** On a touch screen the actions are a row at the bottom, in the thumb's reach */
  const bottom = $derived(touchOnly());
  /** The row's buttons, each with its name under its icon (lib/viewer.css `.viewer-action`) */
  const big = 'viewer-action';

  /**
   * A swipe up or down closes it, like the pictures' viewer: what's shown follows the finger;
   * let go, a flick or a third of the way closes it, else it glides back. Not while a PDF's pages
   * can still scroll that way, nor with two fingers (a pinch).
   */
  function swipeClose(el: HTMLElement) {
    let drag: {
      x: number;
      y: number;
      on: boolean | null;
      samples: DragSamples;
      dy: number;
    } | null = null;
    /** Something under the finger still scrolls in the direction it pulls */
    const scrolls = (from: EventTarget | null, down: boolean) => {
      for (let n = from as HTMLElement | null; n && n !== el; n = n.parentElement)
        if (n.scrollHeight > n.clientHeight + 1 && getComputedStyle(n).overflowY !== 'visible')
          if (down ? n.scrollTop > 0 : n.scrollTop + n.clientHeight < n.scrollHeight - 1)
            return true;
      return false;
    };
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      drag =
        e.touches.length === 1 && t
          ? {
              x: t.clientX,
              y: t.clientY,
              on: null,
              samples: [{ t: e.timeStamp, y: t.clientY }],
              dy: 0,
            }
          : null;
      if (e.touches.length > 1 && drag === null) el.style.translate = '';
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!drag || !t || e.touches.length > 1) return void (drag = null);
      const dx = t.clientX - drag.x;
      const dy = t.clientY - drag.y;
      if (drag.on === null) {
        if (Math.abs(dy) < 4 && Math.abs(dx) < 4) return;
        // Decided on the first move (the only one the page may still keep from scrolling).
        drag.on = Math.abs(dy) > Math.abs(dx) && !scrolls(e.target, dy > 0) && e.cancelable;
        drag.y = t.clientY;
      }
      if (!drag.on) return;
      e.preventDefault();
      drag.dy = t.clientY - drag.y;
      el.style.translate = `0 ${drag.dy}px`;
      track(drag.samples, e.timeStamp, t.clientY);
    };
    const end = (e: TouchEvent) => {
      const d = drag;
      drag = null;
      if (!d?.on) return;
      // (Taken over by the system, e.g. its Back gesture: it goes back, never closes.)
      if (e.type === 'touchcancel') return void (el.style.translate = '');
      const sign = d.dy < 0 ? -1 : 1;
      const { closes, ms } = settleSheet(
        Math.abs(d.dy),
        sign * letGoSpeed(d.samples, e.timeStamp),
        [0, el.clientHeight],
      );
      if (closes) return close();
      el.style.translate = '';
      if (reducedMotion()) return;
      play(
        el,
        {
          key: 'viewer-back',
          kind: 'enter',
          from: { ...REST, ty: d.dy },
          to: REST,
          duration: ms,
          delay: 0,
          curve: CURVES.sheet,
        },
        // (From the drag's own `translate`: a new drag mid-glide takes over from where it is.)
        { name: 'viewer-back', via: 'translate' },
      );
    };
    const opts = { passive: false } as const;
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, opts);
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }
  $effect(() => holdDarkBars());
  closeOnBack(
    () => open,
    close,
    () => backCloses() || touchOnly(),
  );
</script>

{#snippet actions(cls: string, row: boolean)}
  <!-- (On the bottom row in this order; at the top Remove comes first.) -->
  {#if onremove && !row}{@render remove(cls)}{/if}
  {#if onshare}
    <button
      type="button"
      class={cls}
      aria-label={m.attachment_share()}
      {...tip(m.attachment_share())}
      onclick={onshare}
      ><Share2 />{#if row}{@render label(m.attachment_share())}{/if}</button
    >
  {/if}
  <button
    type="button"
    class={cls}
    aria-label={m.attachment_download()}
    {...tip(m.attachment_download())}
    onclick={ondownload}
    ><Download />{#if row}{@render label(m.attachment_download())}{/if}</button
  >
  {#if onremove && row}{@render remove(cls, true)}{/if}
{/snippet}

{#snippet label(text: string)}
  <span class="viewer-action-label" aria-hidden="true">{text}</span>
{/snippet}

{#snippet remove(cls: string, row = false)}
  <button
    type="button"
    class={cls}
    aria-label={m.attachment_remove()}
    {...tip(m.attachment_remove())}
    onclick={() => {
      close();
      onremove?.();
    }}
    ><Trash2 />{#if row}{@render label(m.viewer_label_remove())}{/if}</button
  >
{/snippet}

<DialogPrimitive.Root bind:open onOpenChange={(o) => !o && close()}>
  <DialogPrimitive.Portal>
    <DialogPrimitive.Content
      class="viewer-root fixed inset-0 z-(--z-overlay) flex flex-col text-white outline-none {viewerBg}"
      data-testid="file-viewer"
      aria-describedby={undefined}
      forceMount
    >
      {#snippet child({ props, open })}
        {#if open}
          {#await viewerCss() then}
            <div {...props} in:motionIn={{ preset: FADE }} out:motionOut={{ preset: FADE }}>
              <div
                class="flex shrink-0 items-center gap-1 py-1 pr-[max(env(safe-area-inset-right),0.25rem)] pl-[max(env(safe-area-inset-left),1rem)] pt-[max(env(safe-area-inset-top),0.25rem)]"
              >
                <DialogPrimitive.Title class="min-w-0 flex-1 truncate text-sm font-medium">
                  {file.name}
                </DialogPrimitive.Title>
                {#if pdfFile && pages}
                  <span
                    class="shrink-0 px-1 text-xs tabular-nums opacity-75"
                    data-testid="pdf-page-count">{m.viewer_page({ page, pages })}</span
                  >
                  <button
                    type="button"
                    class={[button, 'max-sm:hidden']}
                    aria-label={m.viewer_zoom_out()}
                    {...tip(m.viewer_zoom_out())}
                    disabled={zoom <= 0.5}
                    onclick={() => pdf?.zoomBy(1 / 1.25)}><ZoomOut /></button
                  >
                  <button
                    type="button"
                    class={[button, 'max-sm:hidden']}
                    aria-label={m.viewer_zoom_in()}
                    {...tip(m.viewer_zoom_in())}
                    disabled={zoom >= 5}
                    onclick={() => pdf?.zoomBy(1.25)}><ZoomIn /></button
                  >
                {/if}
                {#if !bottom}{@render actions(button, false)}{/if}
                <DialogPrimitive.Close class={button} aria-label={m.viewer_close()}>
                  <X />
                </DialogPrimitive.Close>
              </div>
              <div
                class={[
                  'relative min-h-0 flex-1 pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]',
                  !bottom && 'pb-[env(safe-area-inset-bottom)]',
                ]}
                data-testid="viewer-content"
                {@attach swipeClose}
              >
                {#if blob === undefined || failed}
                  <div
                    class="flex size-full flex-col items-center justify-center gap-3 p-6 text-center"
                  >
                    <p class="text-sm opacity-80">{m.attachment_load_failed()}</p>
                    <button
                      type="button"
                      class="rounded-md border border-white/30 px-3 py-1.5 text-sm hover:bg-white/10"
                      onclick={ondownload}>{m.attachment_download()}</button
                    >
                  </div>
                {:else if blob === null || (textFile && text === null)}
                  <div class="flex size-full items-center justify-center">
                    <LoaderCircle class="size-8 animate-spin opacity-70" />
                  </div>
                {:else if pdfFile}
                  <PdfPages
                    bind:this={pdf}
                    {blob}
                    bind:zoom
                    onpage={(p) => (page = p)}
                    onopen={(n) => (pages = n)}
                    onerror={() => (failed = true)}
                  />
                {:else if textFile}
                  <!-- Selectable, wraps; scrolls in itself (a swipe closes only from its ends). -->
                  <pre
                    class="size-full overflow-auto overscroll-contain px-4 pb-4 font-mono text-sm break-words whitespace-pre-wrap select-text"
                    data-testid="viewer-text">{text}</pre>
                {:else if url}
                  <!-- The user's own videos: no captions to offer. -->
                  <!-- svelte-ignore a11y_media_has_caption -->
                  <video
                    src={url}
                    controls
                    autoplay
                    playsinline
                    class="size-full object-contain"
                    onerror={() => (failed = true)}
                    data-testid="viewer-video"
                  ></video>
                {/if}
              </div>
              {#if bottom}
                <div
                  class="flex shrink-0 justify-evenly px-[max(env(safe-area-inset-left),0.5rem)] pt-2 pb-[max(env(safe-area-inset-bottom),0.75rem)]"
                  data-testid="viewer-actions"
                >
                  {@render actions(big, true)}
                </div>
              {/if}
            </div>
          {/await}
        {/if}
      {/snippet}
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>
</DialogPrimitive.Root>
