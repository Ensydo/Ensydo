<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import Archive from '@lucide/svelte/icons/archive';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import Download from '@lucide/svelte/icons/download';
  import FileIcon from '@lucide/svelte/icons/file';
  import FileText from '@lucide/svelte/icons/file-text';
  import FileVideo from '@lucide/svelte/icons/file-video';
  import Pause from '@lucide/svelte/icons/pause';
  import Play from '@lucide/svelte/icons/play';
  import Paperclip from '@lucide/svelte/icons/paperclip';

  /**
   * How attachments show (task iLx3M3gR): today and three options where each kind
   * (picture, video, PDF, audio, text, office files, archives) gets its own little preview.
   * Hand-built mockups on made-up files, not the app: a task's details on a phone, and the same
   * files in a comment. Audio plays (pretend) to show the inline player.
   */

  type Kind = 'image' | 'video' | 'pdf' | 'audio' | 'text' | 'sheet' | 'doc' | 'zip' | 'other';
  interface File {
    id: string;
    name: string;
    kind: Kind;
    size: string;
    /** Video and audio: length; PDF: pages */
    detail?: string;
    seconds?: number;
    /** Pictures and video frames: the made-up photo's colours */
    hue?: number;
    /** Text: its first lines */
    lines?: string[];
  }

  const FILES: File[] = [
    { id: 'p1', name: 'IMG_2041.jpg', kind: 'image', size: '2.4 MB', hue: 205 },
    { id: 'p2', name: 'IMG_2042.jpg', kind: 'image', size: '2.1 MB', hue: 28 },
    {
      id: 'v1',
      name: 'Leak under sink.mp4',
      kind: 'video',
      size: '18 MB',
      detail: '0:42',
      hue: 160,
    },
    { id: 'd1', name: 'Lease agreement.pdf', kind: 'pdf', size: '1.2 MB', detail: '4 pages' },
    {
      id: 'a1',
      name: 'Voice memo.m4a',
      kind: 'audio',
      size: '640 KB',
      detail: '1:12',
      seconds: 72,
    },
    {
      id: 't1',
      name: 'notes.txt',
      kind: 'text',
      size: '2 KB',
      lines: ['Call the landlord', 'Ask about the deposit', 'Plumber: Tue 9–12', 'Keys ×3'],
    },
    { id: 's1', name: 'Costs 2026.xlsx', kind: 'sheet', size: '48 KB' },
    { id: 'w1', name: 'Cover letter.docx', kind: 'doc', size: '32 KB' },
    { id: 'z1', name: 'Photos backup.zip', kind: 'zip', size: '210 MB' },
    { id: 'o1', name: 'track.gpx', kind: 'other', size: '96 KB' },
  ];
  const COMMENT_FILES = FILES.filter((f) => ['p1', 'd1', 'a1'].includes(f.id));

  interface Option {
    id: 'today' | 'tiles' | 'rows' | 'mixed';
    name: string;
    tagline: string;
    pros: string[];
    cons: string[];
    recommended?: boolean;
  }
  const OPTIONS: Option[] = [
    {
      id: 'today',
      name: 'Today',
      tagline: 'Pictures as thumbnails, everything else a plain row with a small grey icon.',
      pros: ['Compact.'],
      cons: [
        'A video, a PDF and a zip look the same; you read the name to tell them apart.',
        'A voice memo has to be opened (downloaded) to hear it.',
      ],
    },
    {
      id: 'tiles',
      name: 'A · Tiles',
      tagline:
        'Every file is a square tile with its own preview, all in one grid. Names under the tiles that aren’t pictures.',
      pros: [
        'One calm grid, like a phone’s gallery; works for 1 file or 20.',
        'Each kind is recognisable at a glance (page, frame, waveform, coloured type).',
      ],
      cons: [
        'Long names get cut to one line.',
        'Audio plays inside a small tile: the waveform is short, no scrubbing.',
        'Size and page count only after opening.',
      ],
    },
    {
      id: 'rows',
      name: 'B · Rich rows',
      tagline:
        'Pictures stay a thumbnail strip; every other file is a row with a little preview on the left and what it is (type, pages, length, size) under its name.',
      pros: [
        'Full names and the details (4 pages, 0:42, 1.2 MB) readable without opening.',
        'Audio gets the whole row: play and a waveform you can scrub.',
        'Closest to today, so the smallest change.',
      ],
      cons: ['Takes the most height with many files.', 'PDF and video previews are small (40 px).'],
    },
    {
      id: 'mixed',
      name: 'C · By kind',
      tagline:
        'Pictures and videos in a grid (videos with ▶ and length), PDFs and documents as page cards you swipe sideways, audio as an inline player, everything else as rows with a coloured type badge.',
      pros: [
        'Each kind shown the way it’s used: look at media, flip through documents, listen to audio, download the rest.',
        'A PDF’s first page is big enough to recognise the document.',
        'Audio plays in place with a scrubbable waveform.',
      ],
      cons: [
        'Up to four different blocks under one task: busier than A or B.',
        'Page cards scroll sideways, so documents past the third are off screen.',
      ],
      recommended: true,
    },
  ];

  let chosen = $state<Option['id']>('mixed');
  const option = $derived(OPTIONS.find((o) => o.id === chosen)!);
  let dark = $state(false);

  // Pretend playback: which audio plays and how far it is (0 to 1).
  let playing = $state<string | null>(null);
  let played = $state<Record<string, number>>({});
  let timer: ReturnType<typeof setInterval> | undefined;
  function toggle(f: File) {
    if (playing === f.id) {
      playing = null;
      return;
    }
    playing = f.id;
    clearInterval(timer);
    timer = setInterval(() => {
      if (!playing) return clearInterval(timer);
      const next = (played[playing] ?? 0) + 0.25 / (f.seconds ?? 60);
      played = { ...played, [playing]: next >= 1 ? 0 : next };
      if (next >= 1) playing = null;
    }, 250);
  }
  function seek(f: File, e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    played = { ...played, [f.id]: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) };
  }
  onDestroy(() => clearInterval(timer));
  onMount(() => {
    // A lab of its own: the app's splash isn't needed.
    document.getElementById('boot-shell')?.remove();
  });

  /** A waveform that's the same every time for a file */
  function bars(id: string, n: number) {
    let seed = [...id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7);
    return Array.from({ length: n }, () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return 0.25 + (seed / 2147483648) * 0.75;
    });
  }
  const clock = (s: number) =>
    `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  const TYPE: Record<Kind, { label: string; tint: string }> = {
    image: { label: 'JPG', tint: 'bg-sky-500' },
    video: { label: 'MP4', tint: 'bg-violet-500' },
    pdf: { label: 'PDF', tint: 'bg-red-500' },
    audio: { label: 'M4A', tint: 'bg-orange-500' },
    text: { label: 'TXT', tint: 'bg-slate-500' },
    sheet: { label: 'XLSX', tint: 'bg-emerald-600' },
    doc: { label: 'DOCX', tint: 'bg-blue-600' },
    zip: { label: 'ZIP', tint: 'bg-amber-500' },
    other: { label: 'GPX', tint: 'bg-zinc-500' },
  };
  const isMedia = (f: File) => f.kind === 'image' || f.kind === 'video';
  const isPage = (f: File) => ['pdf', 'text', 'doc', 'sheet'].includes(f.kind);
</script>

<svelte:head><title>Attachment previews</title></svelte:head>

<!-- A made-up photo: sky, sun and hills in the file's colours. -->
{#snippet photo(f: File)}
  <svg
    viewBox="0 0 100 100"
    preserveAspectRatio="xMidYMid slice"
    class="size-full"
    aria-hidden="true"
  >
    <rect width="100" height="100" fill="hsl({f.hue} 60% 72%)" />
    <circle cx="72" cy="30" r="12" fill="hsl({(f.hue ?? 0) + 40} 90% 85%)" />
    <path d="M0 70 Q30 45 55 68 T100 60 V100 H0Z" fill="hsl({f.hue} 35% 42%)" />
    <path d="M0 85 Q40 70 100 88 V100 H0Z" fill="hsl({f.hue} 30% 28%)" />
  </svg>
{/snippet}

<!-- A document's first page: white, with lines (or the text's first lines, a sheet's grid). -->
{#snippet page(f: File, big: boolean)}
  <div class="relative size-full overflow-hidden bg-white p-[8%] text-zinc-800">
    {#if f.kind === 'text'}
      <div class={['font-mono leading-tight', big ? 'text-[9px]' : 'text-[6px]']}>
        {#each f.lines ?? [] as l (l)}<div class="truncate">{l}</div>{/each}
      </div>
    {:else if f.kind === 'sheet'}
      <div class="grid grid-cols-4 gap-px bg-emerald-200">
        {#each Array(28) as _, i (i)}<div
            class={['h-[7px]', i < 4 ? 'bg-emerald-100' : 'bg-white']}
          ></div>{/each}
      </div>
    {:else}
      <div class="mb-[8%] h-[7%] w-3/5 rounded-sm bg-zinc-700"></div>
      {#each [90, 100, 95, 70, 100, 85, 92, 60, 100, 80] as w, i (i)}
        <div class="mb-[5%] h-[3%] rounded-sm bg-zinc-300" style:width="{w}%"></div>
      {/each}
    {/if}
    <span
      class={[
        'absolute right-0 bottom-0 rounded-tl-md px-1 font-semibold text-white',
        big ? 'text-[10px]' : 'text-[7px]',
        TYPE[f.kind].tint,
      ]}>{TYPE[f.kind].label}</span
    >
  </div>
{/snippet}

{#snippet badge(f: File, size = 'size-10')}
  <span
    class={[
      'flex shrink-0 items-center justify-center rounded-lg text-[10px] font-bold tracking-tight text-white',
      size,
      TYPE[f.kind].tint,
    ]}
  >
    {#if f.kind === 'zip'}<Archive class="size-5" />{:else}{TYPE[f.kind].label}{/if}
  </span>
{/snippet}

{#snippet playButton(f: File, size = 'size-9')}
  <button
    type="button"
    class={[
      'bg-primary text-primary-foreground flex shrink-0 items-center justify-center rounded-full',
      size,
    ]}
    aria-label={playing === f.id ? `Pause ${f.name}` : `Play ${f.name}`}
    onclick={() => toggle(f)}
  >
    {#if playing === f.id}<Pause class="size-4 fill-current" />{:else}<Play
        class="ms-0.5 size-4 fill-current"
      />{/if}
  </button>
{/snippet}

{#snippet wave(f: File, n: number, scrub: boolean)}
  {@const at = played[f.id] ?? 0}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="flex h-8 min-w-0 flex-1 items-center gap-[2px]" onclick={(e) => scrub && seek(f, e)}>
    {#each bars(f.id, n) as h, i (i)}
      <span
        class={[
          'w-full min-w-[2px] rounded-full',
          i / n < at ? 'bg-primary' : 'bg-muted-foreground/35',
        ]}
        style:height="{h * 100}%"
      ></span>
    {/each}
  </div>
{/snippet}

<!-- Audio as a whole row: play, waveform to scrub, time. -->
{#snippet player(f: File, small: boolean)}
  <div
    class={['bg-muted/60 flex items-center gap-3 rounded-xl', small ? 'p-1.5 pe-3' : 'p-2 pe-3']}
  >
    {@render playButton(f, small ? 'size-8' : 'size-10')}
    <div class="min-w-0 flex-1">
      {@render wave(f, small ? 28 : 40, true)}
      {#if !small}<div class="text-muted-foreground truncate text-xs">{f.name}</div>{/if}
    </div>
    <span class="text-muted-foreground shrink-0 text-xs tabular-nums"
      >{playing === f.id || played[f.id]
        ? clock((played[f.id] ?? 0) * (f.seconds ?? 0))
        : f.detail}</span
    >
  </div>
{/snippet}

<!-- Today's AttachmentList, drawn by hand. -->
{#snippet today(files: File[], small: boolean)}
  <div class="flex flex-col gap-2">
    <div class="flex flex-wrap gap-2">
      {#each files.filter((f) => f.kind === 'image') as f (f.id)}
        <div class={['overflow-hidden rounded-md border', small ? 'size-16' : 'size-20']}>
          {@render photo(f)}
        </div>
      {/each}
    </div>
    <ul class="flex flex-col gap-1">
      {#each files.filter((f) => f.kind !== 'image') as f (f.id)}
        <li class="flex items-center gap-2 px-1 py-1 text-sm">
          {#if f.kind === 'pdf'}<FileText class="text-muted-foreground size-4 shrink-0" />
          {:else if f.kind === 'video'}<FileVideo class="text-muted-foreground size-4 shrink-0" />
          {:else}<FileIcon class="text-muted-foreground size-4 shrink-0" />{/if}
          <span class="min-w-0 flex-1 truncate">{f.name}</span>
          <span class="text-muted-foreground shrink-0 text-xs">{f.size}</span>
        </li>
      {/each}
    </ul>
  </div>
{/snippet}

<!-- A: one grid of square tiles. -->
{#snippet tiles(files: File[], small: boolean)}
  <ul class={['grid gap-2', small ? 'grid-cols-4' : 'grid-cols-3']}>
    {#each files as f (f.id)}
      <li class="min-w-0">
        <div
          class="bg-muted relative aspect-square overflow-hidden rounded-lg border"
          title={f.name}
        >
          {#if isMedia(f)}
            {@render photo(f)}
            {#if f.kind === 'video'}
              <span class="absolute inset-0 flex items-center justify-center"
                ><span
                  class="flex size-9 items-center justify-center rounded-full bg-black/50 text-white"
                  ><Play class="ms-0.5 size-4 fill-current" /></span
                ></span
              >
              <span
                class="absolute right-1 bottom-1 rounded bg-black/60 px-1 text-[10px] font-medium text-white tabular-nums"
                >{f.detail}</span
              >
            {/if}
          {:else if isPage(f)}
            <div class="size-full p-2 pb-0">
              <div class="size-full shadow-sm">{@render page(f, false)}</div>
            </div>
          {:else if f.kind === 'audio'}
            <div
              class="flex size-full flex-col items-center justify-center gap-1 bg-orange-50 p-1.5 dark:bg-orange-950/40"
            >
              {@render playButton(f, small ? 'size-7' : 'size-8')}
              {#if !small}
                <div class="flex h-6 w-full">{@render wave(f, 14, false)}</div>
              {/if}
              <span class="text-muted-foreground text-[10px] tabular-nums">{f.detail}</span>
            </div>
          {:else}
            <div class="flex size-full items-center justify-center">
              {@render badge(f, 'size-12')}
            </div>
          {/if}
        </div>
        {#if f.kind !== 'image'}
          <div class="mt-0.5 truncate px-0.5 text-[11px]">{f.name}</div>
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

<!-- B: pictures as a strip, everything else a row with a little preview. -->
{#snippet rows(files: File[], small: boolean)}
  <div class="flex flex-col gap-2">
    <div class="flex flex-wrap gap-2">
      {#each files.filter((f) => f.kind === 'image') as f (f.id)}
        <div class={['overflow-hidden rounded-md border', small ? 'size-16' : 'size-20']}>
          {@render photo(f)}
        </div>
      {/each}
    </div>
    <ul class="flex flex-col gap-1.5">
      {#each files.filter((f) => f.kind !== 'image') as f (f.id)}
        {#if f.kind === 'audio'}
          <li>{@render player(f, small)}</li>
        {:else}
          <li class="flex items-center gap-3 rounded-lg py-0.5">
            {#if f.kind === 'video'}
              <span class="relative size-10 shrink-0 overflow-hidden rounded-md border"
                >{@render photo(f)}<span
                  class="absolute inset-0 flex items-center justify-center bg-black/25 text-white"
                  ><Play class="size-3.5 fill-current" /></span
                ></span
              >
            {:else if isPage(f)}
              <span class="h-10 w-8 shrink-0 overflow-hidden rounded-sm border shadow-xs"
                >{@render page(f, false)}</span
              >
            {:else}
              {@render badge(f)}
            {/if}
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm">{f.name}</span>
              <span class="text-muted-foreground block truncate text-xs"
                >{TYPE[f.kind].label}{f.detail ? ` · ${f.detail}` : ''} · {f.size}</span
              >
            </span>
            {#if !isMedia(f) && !isPage(f)}<Download
                class="text-muted-foreground size-4 shrink-0"
              />{/if}
          </li>
        {/if}
      {/each}
    </ul>
  </div>
{/snippet}

<!-- C: by kind. -->
{#snippet mixed(files: File[], small: boolean)}
  {@const media = files.filter(isMedia)}
  {@const pages = files.filter(isPage)}
  {@const audio = files.filter((f) => f.kind === 'audio')}
  {@const rest = files.filter((f) => !isMedia(f) && !isPage(f) && f.kind !== 'audio')}
  <div class="flex flex-col gap-3">
    {#if media.length}
      <ul class={['grid gap-1.5', small ? 'grid-cols-4' : 'grid-cols-3']}>
        {#each media as f (f.id)}
          <li class="relative aspect-square overflow-hidden rounded-lg">
            {@render photo(f)}
            {#if f.kind === 'video'}
              <span class="absolute inset-0 flex items-center justify-center"
                ><span
                  class="flex size-9 items-center justify-center rounded-full bg-black/50 text-white"
                  ><Play class="ms-0.5 size-4 fill-current" /></span
                ></span
              >
              <span
                class="absolute right-1 bottom-1 rounded bg-black/60 px-1 text-[10px] font-medium text-white tabular-nums"
                >{f.detail}</span
              >
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if pages.length}
      <ul class="-mx-1 flex gap-2 overflow-x-auto px-1 py-1">
        {#each pages as f (f.id)}
          <li class={['shrink-0', small ? 'w-20' : 'w-28']}>
            <div class="aspect-[3/4] overflow-hidden rounded-md border shadow-xs">
              {@render page(f, !small)}
            </div>
            <div class="mt-1 truncate text-xs">{f.name}</div>
            <div class="text-muted-foreground truncate text-[11px]">{f.detail ?? f.size}</div>
          </li>
        {/each}
      </ul>
    {/if}
    {#each audio as f (f.id)}{@render player(f, small)}{/each}
    {#if rest.length}
      <ul class="flex flex-col gap-1">
        {#each rest as f (f.id)}
          <li class="flex items-center gap-3 py-0.5">
            {@render badge(f, 'size-9')}
            <span class="min-w-0 flex-1 truncate text-sm">{f.name}</span>
            <span class="text-muted-foreground shrink-0 text-xs">{f.size}</span>
            <Download class="text-muted-foreground size-4 shrink-0" />
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{/snippet}

{#snippet show(files: File[], small: boolean)}
  {#if chosen === 'today'}{@render today(files, small)}
  {:else if chosen === 'tiles'}{@render tiles(files, small)}
  {:else if chosen === 'rows'}{@render rows(files, small)}
  {:else}{@render mixed(files, small)}{/if}
{/snippet}

<div class={['bg-background text-foreground min-h-dvh', dark && 'dark']}>
  <div class="bg-background text-foreground min-h-dvh">
    <header class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2">
      <h1 class="text-base font-semibold">Attachment previews</h1>
      <Button size="sm" variant="ghost" class="h-7" onclick={() => (dark = !dark)}
        >{dark ? 'Light' : 'Dark'}</Button
      >
      <Button size="sm" variant="ghost" class="ml-auto h-7" href="/">Back to the app</Button>
    </header>

    <div class="flex gap-1 overflow-x-auto border-b px-4 py-2" role="tablist" aria-label="Option">
      {#each OPTIONS as o (o.id)}
        <button
          type="button"
          role="tab"
          aria-selected={o.id === chosen}
          class={[
            'shrink-0 rounded-full border px-3 py-1 text-sm',
            o.id === chosen
              ? 'bg-primary text-primary-foreground border-primary'
              : 'hover:bg-accent',
          ]}
          onclick={() => (chosen = o.id)}
          data-testid="attachments-option">{o.name}{o.recommended ? ' ★' : ''}</button
        >
      {/each}
    </div>

    <div class="mx-auto flex max-w-5xl flex-col gap-6 p-4 lg:flex-row lg:items-start">
      <!-- The phone: a task's details, then a comment with files. -->
      <div
        class="bg-background mx-auto w-full max-w-[400px] shrink-0 rounded-[28px] border p-4 shadow-sm"
      >
        <div class="text-muted-foreground flex items-center gap-1 text-sm">
          <ChevronLeft class="size-4" /> Home
        </div>
        <h2 class="mt-2 text-lg font-semibold">Move out of the flat</h2>
        <p class="text-muted-foreground mt-1 text-sm">
          Hand over by Nov 30. Everything for it below.
        </p>
        <div class="text-muted-foreground mt-4 mb-2 flex items-center gap-1.5 text-xs font-medium">
          <Paperclip class="size-3.5" />
          {FILES.length} attachments
        </div>
        {@render show(FILES, false)}
        <div class="mt-6 border-t pt-4">
          <div class="flex gap-2">
            <span
              class="bg-muted flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
              >A</span
            >
            <div class="min-w-0 flex-1">
              <div class="text-sm">
                <b class="font-medium">Anna</b>
                <span class="text-muted-foreground text-xs">2 h</span>
              </div>
              <p class="text-sm">Signed copy and the meter reading, see the photo.</p>
              <div class="mt-1.5">{@render show(COMMENT_FILES, true)}</div>
            </div>
          </div>
        </div>
      </div>

      <aside class="flex min-w-0 flex-1 flex-col gap-4 pb-8">
        <div>
          <h2 class="flex items-center gap-2 text-base font-semibold">
            {option.name}
            {#if option.recommended}<span
                class="bg-primary text-primary-foreground rounded-full px-2 py-0.5 text-[11px] font-semibold"
                >Recommended</span
              >{/if}
          </h2>
          <p class="text-muted-foreground mt-1 text-sm">{option.tagline}</p>
        </div>
        <section>
          <h3 class="mb-1 text-sm font-semibold text-emerald-600 dark:text-emerald-400">Good</h3>
          <ul class="list-disc space-y-1 pl-5 text-sm">
            {#each option.pros as t (t)}<li>{t}</li>{/each}
          </ul>
        </section>
        <section>
          <h3 class="mb-1 text-sm font-semibold text-rose-600 dark:text-rose-400">Not so good</h3>
          <ul class="list-disc space-y-1 pl-5 text-sm">
            {#each option.cons as t (t)}<li>{t}</li>{/each}
          </ul>
        </section>
        <section class="bg-muted/50 rounded-lg p-3 text-sm">
          <h3 class="mb-1 font-semibold">In all options</h3>
          <ul class="text-muted-foreground list-disc space-y-1 pl-5">
            <li>
              Previews are made on the device from the decrypted file (a PDF’s first page with
              pdf.js, which the viewer already loads; a video’s first frame; a waveform from the
              audio), and cached with the file. The server still sees nothing.
            </li>
            <li>Until a preview is ready, the coloured type badge stands in.</li>
            <li>Tapping opens it full screen as today; audio plays in place.</li>
          </ul>
        </section>
        <section class="bg-muted/50 rounded-lg p-3 text-sm">
          <h3 class="mb-1 font-semibold">My pick: C</h3>
          <p class="text-muted-foreground">
            Attachments here are mostly photos, scans and the odd voice memo. C gives photos the
            room they need, makes a scanned PDF recognisable by its first page, and lets a memo play
            without leaving the task. B is the safe smaller step if C feels too busy.
          </p>
        </section>
      </aside>
    </div>
  </div>
</div>
