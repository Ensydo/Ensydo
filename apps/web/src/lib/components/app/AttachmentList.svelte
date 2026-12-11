<script lang="ts">
  import { tip } from '#lib/tip.js';
  import { onDestroy, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { feedback } from '#lib/feedback.svelte.js';
  import Archive from '@lucide/svelte/icons/archive';
  import Download from '@lucide/svelte/icons/download';
  import ImageIcon from '@lucide/svelte/icons/image';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import PenLine from '@lucide/svelte/icons/pen-line';
  import Play from '@lucide/svelte/icons/play';
  import X from '@lucide/svelte/icons/x';
  import { app } from '#lib/app.svelte.js';
  import { clock, groupOf, kindOf, TINT, typeLabel, type Kind } from '#lib/attachment-kind.js';
  import {
    attachmentBlob,
    canShareFiles,
    download,
    formatProgress,
    formatSize,
    shareFile,
    type Attachment,
  } from '#lib/attachments.js';
  import { handedOver } from '#lib/uploads.svelte.js';
  import { m } from '#lib/i18n.js';
  import { editable } from '#lib/image-edit.js';
  import { readTextSoon } from '#lib/attachment-text.js';
  import { knownPreviews, previewable, previewOf, type Preview } from '#lib/previews.js';
  import { openViewer, type ViewerItem } from '#lib/viewer.js';
  import { viewDrawing } from '#lib/drawing/drawings.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import AudioPlayer from './AudioPlayer.svelte';
  import FileViewer from './FileViewer.svelte';

  /**
   * Attached files (of a task or a comment), each kind shown the way it's used (task iLx3M3gR): pictures and videos in a
   * grid (a click shows pictures full screen, zoomable, with the others: lib/viewer.ts; videos
   * play in FileViewer), documents as page cards that scroll sideways (a PDF or a text file
   * opens in FileViewer, the others download), audio as a player in place (AudioPlayer), everything else
   * as a row with a coloured type badge (a click downloads it). Previews (a photo's thumbnail, a
   * video's frame, a PDF's first page, a waveform) are made on this device when a file nears
   * the screen and kept there (#lib/previews); until then the badge or an icon stands in.
   * Drawings (XHNK3oSe) are picture tiles with a pen badge that open the drawing editor: `ondraw`
   * decides how (edit or only view), without it they're only shown.
   * With `onremove` they can be removed, with `onedit` pictures edited (from the viewer); `uploading` adds placeholders for files on their way,
   * with how far they are (`progress`, 0 to 1). `small` is for comments. With `textOf` (the
   * task's or comment's ID, where this user may change it) files without their text yet get it
   * read, for search (#lib/attachment-text).
   */
  let {
    attachments,
    listId,
    onremove,
    onedit,
    ondraw,
    uploading = [],
    small = false,
    textOf,
  }: {
    attachments: Attachment[];
    /** The list (space) the files are stored in */
    listId: string;
    onremove?: (a: Attachment) => void;
    onedit?: (a: Attachment) => void;
    /** A drawing's tile was clicked */
    ondraw?: (a: Attachment) => void;
    uploading?: {
      key: number;
      name: string;
      progress?: number;
      /** A picture's own bytes (an object URL): shown as its tile while it goes up */
      src?: string | null;
      /** The attachment it became: once that's among `attachments`, it stands in for it */
      id?: string | null;
    }[];
    small?: boolean;
    textOf?: string;
  } = $props();

  // None on a list's read-only page (app.guest): its files come from the link's server.
  const data = (getWorkspace() as ReturnType<typeof getWorkspace> | undefined)?.data;
  /** A file decrypted, from this device's store or the server */
  const blobOf = (a: Attachment) =>
    app.guest ? app.guest.file(a) : attachmentBlob(data!.engine(), app.db, listId, a);
  /** Files can be read (not before the engine is there) */
  const readable = () => !!app.guest || !!data?.reader();
  const kinds = $derived(new Map(attachments.map((a) => [a.id, kindOf(a)] as const)));
  const kind = (a: Attachment): Kind => kinds.get(a.id) ?? 'other';
  const media = $derived(attachments.filter((a) => groupOf(kind(a)) === 'media'));
  const pictures = $derived(media.filter((a) => kind(a) === 'image'));
  const pages = $derived(attachments.filter((a) => groupOf(kind(a)) === 'page'));
  const audio = $derived(attachments.filter((a) => groupOf(kind(a)) === 'audio'));
  const rows = $derived(attachments.filter((a) => groupOf(kind(a)) === 'row'));
  // Files on their way: until the attachment each became is here (then that shows instead, so
  // nothing jumps in between); pictures as tiles from their own bytes, the others as rows.
  const coming = $derived(
    uploading.filter((u) => !u.id || !attachments.some((a) => a.id === u.id)),
  );
  const comingPictures = $derived(coming.filter((u) => u.src));
  // Shown as its attachment now: its placeholder is done (and never comes back, should that
  // attachment go, an edited picture's original).
  $effect(() => {
    for (const u of uploading)
      if (u.id && attachments.some((a) => a.id === u.id)) untrack(() => handedOver(u.key));
  });
  const comingFiles = $derived(coming.filter((u) => !u.src));

  $effect(() => {
    if (!textOf || !data) return;
    for (const a of attachments) readTextSoon({ data, db: app.db, listId, recordId: textOf, a });
  });

  /** Previews asked for: the preview, null when there's none, undefined while it's made */
  const previews = new SvelteMap<string, Preview | null | undefined>();
  // (While a preview is made, one already known stands in: a picture just attached here shows
  // as itself until its thumbnail is there.)
  const preview = (a: Attachment) =>
    previews.get(a.id) ?? knownPreviews.get(a.id) ?? previews.get(a.id);

  function ask(a: Attachment) {
    if (app.guest) return void askGuest(a);
    const engine = data?.reader();
    if (!engine || previews.has(a.id)) return;
    if (!previewable(a)) return void previews.set(a.id, null);
    previews.set(a.id, undefined);
    previewOf(engine, app.db, listId, a).then(
      (p) => previews.set(a.id, p),
      () => previews.set(a.id, null),
    );
  }

  /**
   * On a read-only page nothing is kept: a picture's preview is the picture itself (decrypted
   * here); other files show their badge.
   */
  function askGuest(a: Attachment) {
    if (previews.has(a.id)) return;
    if (kind(a) !== 'image' || !previewable(a)) return void previews.set(a.id, null);
    previews.set(a.id, undefined);
    fullPicture(a).then(
      ({ src, width, height }) => previews.set(a.id, { src, width, height } as Preview),
      () => previews.set(a.id, null),
    );
  }

  /** Asks for the file's preview once it's near the screen. */
  function near(a: Attachment) {
    return (el: HTMLElement) => {
      const known = knownPreviews.get(a.id);
      // Just attached here and shown from its own bytes: its thumbnail is made from them (not
      // downloaded) and takes their place.
      if (known?.local) return void ask(a);
      if (known) return;
      if (typeof IntersectionObserver === 'undefined') return void ask(a);
      const io = new IntersectionObserver(
        (entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          io.disconnect();
          ask(a);
        },
        { rootMargin: '300px' },
      );
      io.observe(el);
      return () => io.disconnect();
    };
  }

  /** Pictures decrypted at full size for the viewer, by attachment ID */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not shown
  const full = new Map<string, Promise<ViewerItem>>();

  function fullPicture(a: Attachment): Promise<ViewerItem> {
    let p = full.get(a.id);
    if (!p) {
      p = blobOf(a).then(async (blob) => {
        const src = URL.createObjectURL(blob);
        const img = new Image();
        img.src = src;
        try {
          await img.decode();
        } catch {
          URL.revokeObjectURL(src);
          throw new Error('not a picture');
        }
        return { src, width: img.naturalWidth, height: img.naturalHeight, alt: a.name };
      });
      full.set(a.id, p);
      p.catch(() => full.delete(a.id));
    }
    return p;
  }

  /**
   * Opens the pictures full screen, at this one: it at full size, the others with their
   * thumbnails at first, each swapped for the full picture once decrypted (those nearest first).
   */
  async function view(a: Attachment) {
    if (!readable()) return;
    let clicked: ViewerItem;
    try {
      clicked = await fullPicture(a);
    } catch {
      feedback.warn({ key: 'attachment', message: m.attachment_load_failed() });
      return;
    }
    const shown = pictures.filter((p) => {
      const pv = preview(p);
      return p.id === a.id || (pv?.src && pv.width && pv.height);
    });
    const items = shown.map((p): ViewerItem => {
      const canEdit = !!onedit && editable(p.type);
      if (p.id === a.id) return { ...clicked, editable: canEdit };
      const pv = preview(p)!;
      return { src: pv.src!, width: pv.width!, height: pv.height!, alt: p.name, editable: canEdit };
    });
    const index = shown.findIndex((p) => p.id === a.id);
    const pswp = await openViewer(items, index, {
      onshare: canShareFiles() ? (i) => void share(shown[i]!) : undefined,
      ondownload: (i) => void save(shown[i]!),
      onremove: onremove && ((i) => onremove(shown[i]!)),
      onedit: onedit && ((i) => onedit(shown[i]!)),
    });
    let closed = false;
    pswp.on('destroy', () => (closed = true));
    const order = shown
      .map((_, i) => i)
      .filter((i) => i !== index)
      .sort((x, y) => Math.abs(x - index) - Math.abs(y - index));
    for (const i of order) {
      if (closed) break;
      try {
        const big = await fullPicture(shown[i]!);
        if (closed) break;
        Object.assign(items[i]!, big);
        pswp.refreshSlideContent(i);
      } catch {
        // Its thumbnail stays.
      }
    }
  }

  /** Text files (JSON, a log, Markdown) up to this size open as text; bigger ones download */
  const TEXT_VIEW_MAX = 1024 * 1024;

  /** The PDF, video or text open full screen, and its contents (null: on its way, undefined: failed) */
  let opened = $state<{ file: Attachment; blob: Blob | null | undefined } | null>(null);

  /** Opens a PDF, a video or a text full screen, decrypting it meanwhile. */
  function show(a: Attachment) {
    if (!readable()) return;
    const s = $state({ file: a, blob: null as Blob | null | undefined });
    opened = s;
    blobOf(a).then(
      (blob) => (s.blob = blob),
      () => (s.blob = undefined),
    );
  }

  function open(a: Attachment) {
    const k = kind(a);
    if (k === 'image') void view(a);
    else if (k === 'drawing') {
      if (ondraw) ondraw(a);
      else void viewDrawing(listId, a);
    } else if (k === 'video' || k === 'pdf' || (k === 'text' && a.size <= TEXT_VIEW_MAX)) show(a);
    else void save(a);
  }

  /** A file that takes longer than this to load says so while it does. */
  const SLOW_MS = 300;

  async function save(a: Attachment) {
    let loading = null as number | null;
    const slow = setTimeout(() => {
      loading = feedback.note(m.attachment_downloading({ name: a.name }), undefined, 120_000);
    }, SLOW_MS);
    try {
      const blob = await blobOf(a);
      clearTimeout(slow);
      await download(blob, a.name);
      // Usually replaced by the note that it's saved already; not when the user backed out.
      if (loading !== null) feedback.dismiss(loading);
    } catch {
      clearTimeout(slow);
      if (loading !== null) feedback.dismiss(loading);
      feedback.warn({ key: 'attachment', message: m.attachment_load_failed() });
    }
  }

  /** Hands it to another app (the viewers' Share, 5flV9Rrl); a second tap meanwhile does nothing */
  let sharing = false;
  async function share(a: Attachment, loaded?: Blob | null) {
    if (sharing) return;
    sharing = true;
    try {
      // (The file the viewer shows already: a browser lets share only soon after the tap.)
      await shareFile(loaded ?? (await blobOf(a)), a.name);
    } catch {
      feedback.warn({ key: 'attachment', message: m.attachment_share_failed({ name: a.name }) });
    } finally {
      sharing = false;
    }
  }

  onDestroy(() => {
    for (const p of full.values())
      p.then(
        (f) => URL.revokeObjectURL(f.src),
        () => undefined,
      );
  });

  /** A drawn page's lines (widths in %) */
  const LINES = [90, 100, 95, 70, 100, 85, 92, 60, 100, 80];
</script>

{#snippet removeButton(a: Attachment)}
  {#if onremove}
    <button
      type="button"
      class="bg-background/90 absolute top-1 right-1 flex size-6 items-center justify-center rounded-full border shadow-xs pointer-fine:opacity-0 pointer-fine:group-hover/att:opacity-100 focus-visible:opacity-100"
      aria-label={m.attachment_remove()}
      onclick={() => onremove(a)}
    >
      <X class="size-3.5" />
    </button>
  {/if}
{/snippet}

{#snippet badge(a: Attachment, size: string)}
  <span
    class={[
      'flex shrink-0 items-center justify-center rounded-control text-tiny font-bold tracking-tight text-white',
      size,
      TINT[kind(a)],
    ]}
    aria-hidden="true"
  >
    {#if kind(a) === 'zip'}<Archive class="size-5" />{:else}{typeLabel(a)}{/if}
  </span>
{/snippet}

<!-- A document's first page: the PDF's own, a text's first lines, or a drawn page. -->
<!-- eslint-disable ensydo-style/tokens -->
{#snippet page(a: Attachment)}
  {@const pv = preview(a)}
  <span class="relative block size-full overflow-hidden bg-white text-zinc-800">
    {#if pv?.src}
      <img src={pv.src} alt="" class="size-full object-cover object-top" />
    {:else if pv?.lines}
      <span
        class={[
          'block p-[8%] font-mono leading-tight whitespace-pre',
          small ? 'text-[5px]' : 'text-[7px]',
        ]}
      >
        {#each pv.lines as l, i (i)}<span class="block truncate">{l || ' '}</span>{/each}
      </span>
    {:else if kind(a) === 'sheet'}
      <span class="grid grid-cols-4 gap-px bg-emerald-200 p-px">
        {#each Array(28) as _, i (i)}<span
            class={['h-[7px]', i < 4 ? 'bg-emerald-100' : 'bg-white']}
          ></span>{/each}
      </span>
    {:else}
      <span class="block p-[8%]">
        <span class="mb-[8%] block h-1.5 w-3/5 rounded-sm bg-zinc-700"></span>
        {#each LINES as w, i (i)}
          <span class="mb-[5%] block h-[3px] rounded-sm bg-zinc-300" style:width="{w}%"></span>
        {/each}
      </span>
    {/if}
    {#if pv === undefined && previews.has(a.id)}
      <span class="absolute inset-0 flex items-center justify-center bg-white/60">
        <LoaderCircle class="size-4 animate-spin text-zinc-500" />
      </span>
    {/if}
    <span
      class={[
        'absolute right-0 bottom-0 rounded-tl-md px-1 font-semibold text-white',
        small ? 'text-[7px]' : 'text-tiny',
        TINT[kind(a)],
      ]}>{typeLabel(a)}</span
    >
  </span>
{/snippet}
<!-- eslint-enable ensydo-style/tokens -->

{#snippet progressBar(u: { name: string; progress?: number }, cls: string)}
  {@const percent = Math.round((u.progress ?? 0) * 100)}
  <span
    class={['block h-1 overflow-hidden rounded-full', cls]}
    role="progressbar"
    aria-label={m.attachment_uploading({ name: u.name })}
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={percent}
    data-testid="upload-progress"
  >
    <span
      class={[
        // motion-exception: a progress bar fills by its width; scaleX would squash the rounded end
        'bg-state block h-full rounded-full transition-[width] duration-(--motion-move)',
      ]}
      style:width="{percent}%"
    ></span>
  </span>
{/snippet}

{#if attachments.length || coming.length}
  <section
    class={['flex shrink-0 flex-col gap-3', !small && 'mt-3', small && 'mt-1.5']}
    aria-label={m.attachments()}
    data-testid="attachments"
  >
    {#if media.length || comingPictures.length}
      <ul
        class={[
          'grid gap-1.5',
          small
            ? 'grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))]'
            : 'grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))]',
        ]}
      >
        {#each media as a (a.id)}
          {@const pv = preview(a)}
          <li class="group/att relative aspect-square" data-testid="attachment" {@attach near(a)}>
            <button
              type="button"
              class={[
                'relative flex size-full items-center justify-center overflow-hidden rounded-control focus-ring',
                // A drawing on its own background, dark as Excalidraw draws it dark.
                kind(a) === 'drawing' ? 'bg-white dark:bg-[#121212]' : 'bg-muted',
              ]}
              aria-label={m.attachment_open({ name: a.name })}
              {...tip(a.name)}
              onclick={() => open(a)}
            >
              {#if pv?.src && kind(a) === 'drawing'}
                <!-- Excalidraw's own dark mode: the light picture inverted, colours turned back. -->
                <img
                  src={pv.src}
                  alt={a.name}
                  class="size-full object-contain p-1.5 dark:[filter:invert(93%)_hue-rotate(180deg)]"
                  data-testid="drawing-preview"
                />
                <span
                  class="ring-foreground/15 pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset"
                  aria-hidden="true"
                ></span>
              {:else if pv?.src}
                <img src={pv.src} alt={a.name} class="size-full object-cover" />
                <!-- A hairline over the picture's edge: a white screenshot stays visible on a white
                     page, like documents' pages (Rv6bVNX1). -->
                <span
                  class="ring-foreground/15 pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset"
                  aria-hidden="true"
                ></span>
              {:else if pv === undefined && previews.has(a.id)}
                <LoaderCircle class="text-muted-foreground size-5 animate-spin" />
              {:else if kind(a) === 'image'}
                <ImageIcon class="text-muted-foreground size-6" />
              {/if}
              {#if kind(a) === 'drawing'}
                {#if !pv?.src && !(pv === undefined && previews.has(a.id))}
                  <PenLine class="text-muted-foreground size-6" />
                {/if}
                <span
                  class={[
                    'bg-background/90 text-foreground absolute right-1.5 bottom-1.5 grid place-items-center rounded-full border shadow-sm',
                    small ? 'size-5' : 'size-6',
                  ]}
                  aria-hidden="true"
                  data-testid="drawing-badge"
                  ><PenLine class={small ? 'size-3' : 'size-3.5'} /></span
                >
              {/if}
              {#if kind(a) === 'video'}
                <span class="absolute inset-0 flex items-center justify-center" aria-hidden="true">
                  <span
                    class={[
                      'flex items-center justify-center rounded-full bg-scrim text-white',
                      small ? 'size-7' : 'size-9',
                    ]}><Play class="ms-0.5 size-4 fill-current" /></span
                  >
                </span>
                {#if pv?.duration}
                  <span
                    class="absolute right-1 bottom-1 rounded bg-scrim px-1 text-tiny font-medium text-white tabular-nums"
                    >{clock(pv.duration)}</span
                  >
                {/if}
              {/if}
            </button>
            {@render removeButton(a)}
          </li>
        {/each}
        {#each comingPictures as u (u.key)}
          <li class="relative aspect-square" data-testid="attachment-uploading">
            <span class="bg-muted relative block size-full overflow-hidden rounded-control">
              <img src={u.src} alt={u.name} class="size-full object-cover" />
              <span
                class="ring-foreground/15 pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset"
                aria-hidden="true"
              ></span>
              {@render progressBar(u, 'bg-background/80 absolute inset-x-1.5 bottom-1.5')}
            </span>
          </li>
        {/each}
      </ul>
    {/if}

    {#if pages.length}
      <ul class="-mx-1 flex gap-2 overflow-x-auto px-1 py-1">
        {#each pages as a (a.id)}
          {@const pv = preview(a)}
          <li
            class={['group/att relative shrink-0', small ? 'w-20' : 'w-28']}
            data-testid="attachment"
            {@attach near(a)}
          >
            <button
              type="button"
              class="block w-full text-left focus-ring-inset"
              aria-label={m.attachment_open({ name: a.name })}
              {...tip(a.name)}
              onclick={() => open(a)}
            >
              <span class="block aspect-[3/4] overflow-hidden rounded-md border shadow-xs">
                {@render page(a)}
              </span>
              <span class="mt-1 block truncate text-xs">{a.name}</span>
              <span class="text-muted-foreground block truncate text-micro"
                >{pv?.pages ? m.attachment_pages({ count: pv.pages }) : formatSize(a.size)}</span
              >
            </button>
            {@render removeButton(a)}
          </li>
        {/each}
      </ul>
    {/if}

    {#each audio as a (a.id)}
      <div {@attach near(a)}>
        <AudioPlayer
          file={a}
          {listId}
          preview={preview(a)}
          {small}
          onremove={onremove && (() => onremove(a))}
        />
      </div>
    {/each}

    {#if rows.length || comingFiles.length}
      <ul class="flex flex-col gap-1">
        {#each rows as a (a.id)}
          <li
            class="group/att hover:bg-accent flex items-center gap-3 rounded-md py-0.5 pe-1 text-sm"
            data-testid="attachment"
          >
            {@render badge(a, small ? 'size-8' : 'size-9')}
            <button
              type="button"
              class="min-w-0 flex-1 truncate text-left"
              {...tip(a.name)}
              aria-label={m.attachment_open({ name: a.name })}
              onclick={() => open(a)}>{a.name}</button
            >
            <span class="text-muted-foreground shrink-0 text-xs">{formatSize(a.size)}</span>
            {#if onremove}
              <Button
                variant="ghost"
                size="icon-xs"
                class="pointer-fine:opacity-0 pointer-fine:group-hover/att:opacity-100"
                aria-label={m.attachment_remove()}
                onclick={() => onremove(a)}
              >
                <X />
              </Button>
            {:else}
              <Download class="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
            {/if}
          </li>
        {/each}
        {#each comingFiles as u (u.key)}
          <li
            class="text-muted-foreground flex flex-col gap-1 px-1 py-1 text-sm"
            data-testid="attachment-uploading"
          >
            <span class="flex items-center gap-2">
              <LoaderCircle class="size-4 shrink-0 animate-spin" />
              <span class="min-w-0 flex-1 truncate">{m.attachment_uploading({ name: u.name })}</span
              >
              <span class="shrink-0 text-xs tabular-nums"
                >{formatProgress(Math.round((u.progress ?? 0) * 100) / 100)}</span
              >
            </span>
            {@render progressBar(u, 'bg-muted ms-6')}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

{#if opened}
  {@const file = opened.file}
  <FileViewer
    {file}
    blob={opened.blob}
    onclose={() => (opened = null)}
    onshare={canShareFiles() ? () => void share(file, opened?.blob) : undefined}
    ondownload={() => void save(file)}
    onremove={onremove && (() => onremove(file))}
  />
{/if}
