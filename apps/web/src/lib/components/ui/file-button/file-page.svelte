<script lang="ts">
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';

  /**
   * A document's first page: the PDF's own (`src`), a text's first `lines`, or a drawn page (a
   * `sheet`'s cells). Its type's `label` in the corner, in that type's `tint`
   */
  let {
    src,
    lines,
    sheet = false,
    loading = false,
    small = false,
    label,
    tint,
  }: {
    src?: string;
    lines?: string[];
    sheet?: boolean;
    loading?: boolean;
    small?: boolean;
    label: string;
    tint: string;
  } = $props();

  /** A drawn page's lines (widths in %) */
  const DRAWN = [90, 100, 95, 70, 100, 85, 92, 60, 100, 80];
</script>

<span class="relative block size-full overflow-hidden bg-white text-zinc-800">
  {#if src}
    <img {src} alt="" class="size-full object-cover object-top" />
  {:else if lines}
    <span
      class={[
        'block p-[8%] font-mono leading-tight whitespace-pre',
        small ? 'text-[5px]' : 'text-[7px]',
      ]}
    >
      {#each lines as l, i (i)}<span class="block truncate">{l || ' '}</span>{/each}
    </span>
  {:else if sheet}
    <span class="grid grid-cols-4 gap-px bg-emerald-200 p-px">
      {#each Array(28) as _, i (i)}<span
          class={['h-[7px]', i < 4 ? 'bg-emerald-100' : 'bg-white']}
        ></span>{/each}
    </span>
  {:else}
    <span class="block p-[8%]">
      <span class="mb-[8%] block h-1.5 w-3/5 rounded-sm bg-zinc-700"></span>
      {#each DRAWN as w, i (i)}
        <span class="mb-[5%] block h-bar-thin rounded-sm bg-zinc-300" style:width="{w}%"></span>
      {/each}
    </span>
  {/if}
  {#if loading}
    <span class="absolute inset-0 flex items-center justify-center bg-white/60">
      <LoaderCircle class="size-4 animate-spin text-zinc-500" />
    </span>
  {/if}
  <span
    class={[
      'absolute right-0 bottom-0 rounded-tl-md px-1 font-semibold text-white',
      small ? 'text-[7px]' : 'text-tiny',
      tint,
    ]}>{label}</span
  >
</span>
