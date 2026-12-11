<script module lang="ts">
  /** Pauses the player that plays now: one at a time. */
  let pauseCurrent: (() => void) | null = null;
</script>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Pause from '@lucide/svelte/icons/pause';
  import Play from '@lucide/svelte/icons/play';
  import X from '@lucide/svelte/icons/x';
  import { app } from '#lib/app.svelte.js';
  import { clock } from '#lib/attachment-kind.js';
  import { attachmentBlob, type Attachment } from '#lib/attachments.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import { BARS, type Preview } from '#lib/previews.js';
  import { tip } from '#lib/tip.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * An audio attachment played in place (AttachmentList): play/pause, the waveform to tap or drag
   * to a moment (arrow keys too), the time. The file is decrypted on the first play; the waveform
   * and length come from its preview (#lib/previews) until then.
   */
  let {
    file,
    listId,
    preview,
    small = false,
    onremove,
  }: {
    file: Attachment;
    listId: string;
    preview: Preview | null | undefined;
    small?: boolean;
    onremove?: () => void;
  } = $props();

  const { data } = getWorkspace();

  let audio: HTMLAudioElement | null = null;
  let url: string | null = null;
  let playing = $state(false);
  let loading = $state(false);
  /** Where it is, in seconds */
  let time = $state(0);
  /** Its length as the browser read it */
  let length = $state(0);
  const duration = $derived(length || preview?.duration || 0);
  const flat = Array.from({ length: BARS }, () => 0.3);
  const bars = $derived(preview?.peaks?.length ? preview.peaks : flat);
  const shownBars = $derived(small ? bars.filter((_, i) => i % 3 !== 2) : bars);
  const at = $derived(duration ? time / duration : 0);

  function pause() {
    audio?.pause();
  }

  async function element(): Promise<HTMLAudioElement | null> {
    if (audio) return audio;
    const engine = data.reader();
    if (!engine || loading) return null;
    loading = true;
    try {
      const blob = await attachmentBlob(engine, app.db, listId, file);
      if (destroyed) return null;
      url = URL.createObjectURL(blob);
      const el = new Audio(url);
      el.preload = 'auto';
      el.addEventListener('play', () => (playing = true));
      el.addEventListener('pause', () => (playing = false));
      el.addEventListener('ended', () => {
        playing = false;
        time = 0;
      });
      el.addEventListener('timeupdate', () => (time = el.currentTime));
      el.addEventListener('loadedmetadata', () => {
        if (Number.isFinite(el.duration)) length = el.duration;
      });
      audio = el;
      return el;
    } catch {
      feedback.warn({ key: 'attachment', message: m.attachment_load_failed() });
      return null;
    } finally {
      loading = false;
    }
  }

  async function toggle() {
    if (playing) return pause();
    const el = await element();
    if (!el) return;
    if (pauseCurrent !== pause) pauseCurrent?.();
    pauseCurrent = pause;
    try {
      await el.play();
    } catch {
      // A format this browser can't play.
      feedback.warn({ key: 'attachment', message: m.attachment_load_failed() });
    }
  }

  async function seek(fraction: number) {
    const f = Math.min(1, Math.max(0, fraction));
    if (duration) time = f * duration;
    const el = await element();
    if (el && Number.isFinite(el.duration)) el.currentTime = f * el.duration;
  }

  let dragging = false;
  function fractionAt(e: PointerEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return (e.clientX - r.left) / r.width;
  }
  function onpointerdown(e: PointerEvent) {
    dragging = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    void seek(fractionAt(e));
  }
  function onpointermove(e: PointerEvent) {
    if (dragging && duration) time = Math.min(1, Math.max(0, fractionAt(e))) * duration;
  }
  function onpointerup(e: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    void seek(fractionAt(e));
  }
  function onkeydown(e: KeyboardEvent) {
    if (!duration) return;
    const step = { ArrowLeft: -5, ArrowRight: 5, Home: -Infinity, End: Infinity }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    void seek((time + step) / duration);
  }

  let destroyed = false;
  onDestroy(() => {
    destroyed = true;
    audio?.pause();
    if (pauseCurrent === pause) pauseCurrent = null;
    if (audio) {
      audio.removeAttribute('src');
      audio.load();
    }
    if (url) URL.revokeObjectURL(url);
  });
</script>

<div
  class={[
    'group/att bg-fill-quiet relative flex items-center gap-3 rounded-surface',
    small ? 'p-1.5 pe-3' : 'p-2 pe-3',
  ]}
  data-testid="attachment"
>
  <button
    type="button"
    class={[
      'bg-primary text-primary-foreground flex shrink-0 items-center justify-center rounded-full',
      small ? 'size-8' : 'size-10',
    ]}
    aria-label={playing ? m.audio_pause({ name: file.name }) : m.audio_play({ name: file.name })}
    {...tip(file.name)}
    onclick={() => void toggle()}
    data-testid="audio-play"
  >
    {#if loading}
      <LoaderCircle class="size-4 animate-spin" />
    {:else if playing}
      <Pause class="size-4 fill-current" />
    {:else}
      <Play class="ms-0.5 size-4 fill-current" />
    {/if}
  </button>
  <div class="min-w-0 flex-1">
    <div
      class="flex h-8 cursor-pointer touch-pan-y items-center gap-px overflow-hidden rounded-sm focus-ring"
      role="slider"
      tabindex="0"
      aria-label={m.audio_position({ name: file.name })}
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(time)}
      aria-valuetext={clock(time)}
      {onpointerdown}
      {onpointermove}
      {onpointerup}
      onpointercancel={() => (dragging = false)}
      {onkeydown}
      data-testid="audio-wave"
    >
      {#each shownBars as h, i (i)}
        <span
          class={[
            'min-w-px flex-1 rounded-full',
            (i + 0.5) / shownBars.length <= at ? 'bg-state' : 'bg-muted-foreground/35',
          ]}
          style:height="{Math.max(0.12, h) * 100}%"
        ></span>
      {/each}
    </div>
    {#if !small}<div class="text-muted-foreground truncate text-xs">{file.name}</div>{/if}
  </div>
  <span class="text-muted-foreground shrink-0 text-xs tabular-nums" data-testid="audio-time"
    >{playing || time ? clock(time) : duration ? clock(duration) : ''}</span
  >
  {#if onremove}
    <button
      type="button"
      class="bg-background/90 absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full border shadow-xs pointer-fine:opacity-0 pointer-fine:group-hover/att:opacity-100 focus-visible:opacity-100"
      aria-label={m.attachment_remove()}
      onclick={onremove}
    >
      <X class="size-3.5" />
    </button>
  {/if}
</div>
