<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import Download from '@lucide/svelte/icons/download';
  import ImagePlus from '@lucide/svelte/icons/image-plus';
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import ImageEditor, { type Variant } from './ImageEditor.svelte';
  import { samples } from './samples';

  /**
   * An image editor for attachments: crop (with rotate) and draw (pen, arrow, box,
   * blur), opened from the picture viewer's Edit or before a new photo is attached. A hand-built
   * mockup on a made-up task, not the app, but the editor itself works (canvas, pinch, undo, the
   * saved file at full size). Two ways to lay out its tools.
   */

  interface Pic {
    id: string;
    name: string;
    type: string;
    blob: Blob;
    url: string;
    /** Before the last edit, while it can still be restored */
    original?: Pic;
  }

  const VARIANTS: { id: Variant; name: string; desc: string; recommended?: boolean }[] = [
    {
      id: 'tabs',
      name: 'Crop · Draw',
      desc: 'Two tabs. Draw’s tools, colours and sizes show only once Draw is picked.',
      recommended: true,
    },
    {
      id: 'row',
      name: 'All tools in a row',
      desc: 'Crop, Pen, Arrow, Box and Blur side by side: one tap to any tool, a busier bar.',
    },
  ];
  const VARIANT_KEY = 'image-edit-lab:variant';

  let variant = $state<Variant>('tabs');
  let dark = $state(false);
  let pics = $state<Pic[]>([]);
  /** The picture open in the viewer */
  let viewing = $state<string | null>(null);
  /** The editor: on a picture of the task, or on a new photo before it's attached */
  let editing = $state<{ pic: Pic; image: ImageBitmap; isNew: boolean } | null>(null);
  /** A note at the bottom, with one action */
  let note = $state<{ text: string; action?: [string, () => void] } | null>(null);
  /** Add photo opens the editor first (else it's attached at once, Edit in the note) */
  let editFirst = $state(true);
  let picker = $state<HTMLInputElement | null>(null);
  let noteTimer: ReturnType<typeof setTimeout> | undefined;

  const pic = (name: string, type: string, blob: Blob): Pic => ({
    id: crypto.randomUUID(),
    name,
    type,
    blob,
    url: URL.createObjectURL(blob),
  });

  onMount(async () => {
    document.getElementById('boot-shell')?.remove();
    const saved = localStorage.getItem(VARIANT_KEY);
    if (saved === 'tabs' || saved === 'row') variant = saved;
    pics = (await samples()).map((s) => pic(s.name, s.type, s.blob));
  });
  onDestroy(() => {
    for (const p of pics) URL.revokeObjectURL(p.url);
  });

  $effect(() => localStorage.setItem(VARIANT_KEY, variant));

  function tell(text: string, action?: [string, () => void]) {
    clearTimeout(noteTimer);
    note = { text, action };
    noteTimer = setTimeout(() => (note = null), 6000);
  }

  async function edit(p: Pic, isNew = false) {
    try {
      editing = { pic: p, image: await createImageBitmap(p.blob), isNew };
    } catch {
      // HEIC and the like: Chromium can't decode them
      if (isNew) {
        pics = [...pics, p];
        tell('Can’t edit this kind of picture: attached as it is.');
      } else tell('Can’t edit this kind of picture.');
    }
  }

  function saved(blob: Blob | null) {
    if (!editing) return;
    const { pic: p, isNew } = editing;
    editing.image.close();
    editing = null;
    if (isNew) {
      pics = [...pics, blob ? { ...pic(p.name, blob.type, blob) } : p];
      return;
    }
    if (!blob) return;
    const next: Pic = { ...pic(p.name, blob.type, blob), original: p };
    pics = pics.map((q) => (q.id === p.id ? next : q));
    viewing = next.id;
    tell('Edited. The original is kept.', ['Restore', () => restore(next.id)]);
  }

  function restore(id: string) {
    const p = pics.find((q) => q.id === id);
    if (!p?.original) return;
    const o = p.original;
    pics = pics.map((q) => (q.id === id ? o : q));
    if (viewing === id) viewing = o.id;
    URL.revokeObjectURL(p.url);
    tell('Original restored.');
  }

  function picked(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const p = pic(file.name, file.type, file);
    if (editFirst) return void edit(p, true);
    pics = [...pics, p];
    tell('Attached.', [
      'Edit',
      () => {
        note = null;
        void edit(p);
      },
    ]);
  }

  const shown = $derived(pics.find((p) => p.id === viewing));
  const kb = (b: Blob) =>
    b.size > 1e6 ? `${(b.size / 1e6).toFixed(1)} MB` : `${Math.round(b.size / 1e3)} KB`;
  const iconButton = 'grid size-10 place-items-center rounded-full text-white/90 hover:bg-white/10';
</script>

<svelte:head><title>Image editor</title></svelte:head>

<div class={['bg-background text-foreground min-h-dvh', dark && 'dark']}>
  <div class="bg-background text-foreground min-h-dvh">
    <header class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2">
      <h1 class="text-base font-semibold">Image editor</h1>
      <Button size="sm" variant="ghost" class="h-7" onclick={() => (dark = !dark)}
        >{dark ? 'Light' : 'Dark'}</Button
      >
      <Button size="sm" variant="ghost" class="ml-auto h-7" href="/">Back to the app</Button>
    </header>

    <div class="flex gap-1 overflow-x-auto border-b px-4 py-2" role="tablist" aria-label="Tools">
      {#each VARIANTS as v (v.id)}
        <button
          type="button"
          role="tab"
          aria-selected={v.id === variant}
          class={[
            'shrink-0 rounded-full border px-3 py-1 text-sm',
            v.id === variant
              ? 'bg-primary text-primary-foreground border-primary'
              : 'hover:bg-accent',
          ]}
          onclick={() => (variant = v.id)}
          data-testid="image-edit-variant">{v.name}{v.recommended ? ' ★' : ''}</button
        >
      {/each}
      <label class="ml-auto flex shrink-0 items-center gap-2 pl-3 text-sm">
        <input type="checkbox" bind:checked={editFirst} data-testid="image-edit-first" />
        Edit before attaching
      </label>
    </div>

    <div class="mx-auto flex max-w-5xl flex-col gap-6 p-4 lg:flex-row lg:items-start">
      <!-- The phone: a task with pictures, the viewer, the editor -->
      <div
        class="bg-background relative mx-auto h-[min(820px,calc(100dvh-8rem))] min-h-[560px] w-full max-w-[400px] shrink-0 overflow-hidden rounded-[28px] border shadow-sm"
        data-testid="image-edit-phone"
      >
        <div class="h-full overflow-y-auto p-4">
          <div class="text-muted-foreground flex items-center gap-1 text-sm">
            <ChevronLeft class="size-4" /> Home
          </div>
          <h2 class="mt-2 text-lg font-semibold">Fix the leaky tap</h2>
          <p class="text-muted-foreground mt-1 text-sm">
            New cartridge is ordered. Photo of where it drips below.
          </p>
          <div
            class="text-muted-foreground mt-4 mb-2 flex items-center gap-1.5 text-xs font-medium"
          >
            <Paperclip class="size-3.5" />
            {pics.length} attachments
          </div>
          <div class="grid grid-cols-3 gap-2">
            {#each pics as p (p.id)}
              <button
                type="button"
                class="bg-muted aspect-square overflow-hidden rounded-xl"
                aria-label="Open {p.name}"
                onclick={() => (viewing = p.id)}
                data-testid="image-edit-thumb"
              >
                <img src={p.url} alt="" class="size-full object-cover" />
              </button>
            {/each}
            <button
              type="button"
              class="text-muted-foreground hover:bg-accent flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border border-dashed text-xs"
              onclick={() => picker?.click()}
            >
              <ImagePlus class="size-5" />
              Add photo
            </button>
          </div>
          <input bind:this={picker} type="file" accept="image/*" class="hidden" onchange={picked} />
        </div>

        {#if shown}
          <!-- Like the app's viewer (PhotoSwipe): name, edit, download, remove, close -->
          <div class="absolute inset-0 z-20 flex flex-col bg-black" data-testid="image-viewer">
            <div class="flex h-14 shrink-0 items-center gap-1 px-2 text-white">
              <div class="min-w-0 flex-1 px-2">
                <div class="truncate text-sm font-medium">{shown.name}</div>
                <div class="text-xs text-white/50">{kb(shown.blob)}</div>
              </div>
              <button
                type="button"
                class={iconButton}
                aria-label="Edit"
                onclick={() => edit(shown)}
                data-testid="image-viewer-edit"><Pencil class="size-5" /></button
              >
              <button type="button" class={iconButton} aria-label="Download"
                ><Download class="size-5" /></button
              >
              <button type="button" class={iconButton} aria-label="Remove"
                ><Trash2 class="size-5" /></button
              >
              <button
                type="button"
                class={iconButton}
                aria-label="Close"
                onclick={() => (viewing = null)}><X class="size-5" /></button
              >
            </div>
            <img src={shown.url} alt={shown.name} class="min-h-0 flex-1 object-contain" />
          </div>
        {/if}

        {#if editing}
          <ImageEditor
            image={editing.image}
            type={editing.pic.type}
            {variant}
            saveLabel={editing.isNew ? 'Attach' : 'Save'}
            onsave={saved}
            oncancel={() => {
              editing?.image.close();
              editing = null;
            }}
          />
        {/if}

        {#if note}
          <div
            class="absolute inset-x-3 bottom-24 z-40 flex items-center gap-3 rounded-full bg-zinc-800 py-2 pr-2 pl-4 text-sm text-white shadow-lg"
            role="status"
          >
            <span class="flex-1">{note.text}</span>
            {#if note.action}
              {@const [label, run] = note.action}
              <button
                type="button"
                class="rounded-full px-3 py-1 font-semibold text-sky-300 hover:bg-white/10"
                onclick={run}>{label}</button
              >
            {/if}
          </div>
        {/if}
      </div>

      <div class="flex min-w-0 flex-1 flex-col gap-4 text-sm">
        <section>
          <h2 class="font-semibold">{VARIANTS.find((v) => v.id === variant)?.name}</h2>
          <p class="text-muted-foreground mt-1">{VARIANTS.find((v) => v.id === variant)?.desc}</p>
        </section>
        <section>
          <h2 class="font-semibold">Try</h2>
          <ul class="text-muted-foreground mt-1 list-disc space-y-1 pl-5">
            <li>Open the screenshot, Edit, and blur the card number and address.</li>
            <li>Crop the photo to Square, rotate it, draw an arrow at the tree.</li>
            <li>Pinch (or scroll the wheel) to zoom while drawing; one finger draws, two pan.</li>
            <li>Save, then Restore in the note: the original stays until you remove it.</li>
            <li>
              Add photo: your own picture opens in the editor first, Attach adds it. Untick “Edit
              before attaching” to attach at once, with Edit in the note.
            </li>
          </ul>
        </section>
        <section>
          <h2 class="font-semibold">How it would work in the app</h2>
          <ul class="text-muted-foreground mt-1 list-disc space-y-1 pl-5">
            <li>
              Save adds the edited copy where the old one was and removes the old one (kept, as
              removed attachments are), so Restore is free. No sync or format change.
            </li>
            <li>
              Edits are applied to the full picture only on Save, at most 4096 px on the long side.
              PNG stays PNG (screenshots), the rest is saved as JPEG; location data in the photo is
              dropped.
            </li>
            <li>HEIC pictures can’t be decoded in the browser: no Edit for them.</li>
            <li>Not in this mockup: text labels, a highlighter, editing in comments.</li>
          </ul>
        </section>
      </div>
    </div>
  </div>
</div>
