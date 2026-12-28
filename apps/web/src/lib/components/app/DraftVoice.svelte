<!--
  The new task sheet's mic, where its ↑ is while nothing is typed: speaks the title (and Ask's
  question, t0eCIQXR). A tap listens
  (the button turns into a red pill with a stop square and moving bars, the words go into the title as they're heard),
  a tap on the pill stops; a while without a word stops it too. The first time it explains where
  the speech is turned into text, then the browser asks for the microphone (lib/voice.svelte.ts).
-->
<script lang="ts">
  import Mic from '@lucide/svelte/icons/mic';
  import { onDestroy } from 'svelte';
  import { m } from '#lib/i18n.js';
  import { tip } from '#lib/tip.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { listen, voice, type VoiceEnd } from '#lib/voice.svelte.js';
  import BottomSheet from './BottomSheet.svelte';

  let {
    value,
    onheard,
    listening = $bindable(false),
  }: {
    /** The text so far: the heard words go after it */
    value: string;
    /** The text with what's been heard so far in this go */
    onheard: (text: string) => void;
    listening?: boolean;
  } = $props();

  let stop: (() => void) | null = $state(null);
  let explaining = $state(false);
  let note = $state('');
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  /** The text before this go, the heard words go after it */
  let before = '';

  function say(text: string) {
    note = text;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => (note = ''), 4000);
  }

  function heard(text: string) {
    if (!text) return;
    // The recognizer doesn't capitalise; a title starts with a capital as when typed.
    const words = before ? text : text.charAt(0).toLocaleUpperCase() + text.slice(1);
    onheard(before ? `${before} ${words}` : words);
  }

  function ended(end: VoiceEnd) {
    stop = null;
    listening = false;
    if (end === 'denied') say(m.voice_denied());
    else if (end === 'language') say(m.voice_language());
    else if (end === 'failed' || (end === 'silence' && !value.trim())) say(m.voice_failed());
  }

  function start() {
    note = '';
    before = value.trim();
    listening = true;
    stop = listen({ ontext: heard, onend: ended });
  }

  function tap() {
    if (listening) return stop?.();
    if (!voice.explained) {
      explaining = true;
      return;
    }
    start();
  }

  function go() {
    voice.markExplained();
    explaining = false;
    start();
  }

  const explanation = $derived(
    voice.info?.where === 'google' ? m.voice_explain_google() : m.voice_explain_browser(),
  );

  /** Stops listening now (its sheet closing: the mic isn't left on while it slides away) */
  export function stopListening() {
    stop?.();
  }

  onDestroy(() => {
    stop?.();
    clearTimeout(noteTimer);
  });
</script>

{#if note}
  <span
    class="text-muted-foreground text-meta ms-1.5 min-w-0 truncate"
    role="status"
    data-testid="voice-note">{note}</span
  >
{/if}
{#if listening}
  <!-- As wide as the mic's room allows: the footer row keeps its chips (a "Listening" label made
       it wrap). The red and the moving bars say it's listening; screen readers hear it. -->
  <button
    type="button"
    class="bg-destructive ms-1.5 flex h-10 shrink-0 items-center gap-2 rounded-full ps-3.5 pe-3.5 text-white shadow-sm"
    aria-label={m.voice_stop()}
    data-testid="voice-stop"
    onclick={tap}
  >
    <span class="size-3.5 rounded bg-current"></span>
    <span class="sr-only" role="status">{m.voice_listening()}</span>
    <span class="flex h-4 items-center gap-0.5" aria-hidden="true">
      {#each [0, 1, 2] as i (i)}
        <span
          class="voice-bar w-[3px] rounded-full bg-current"
          style:height="7px"
          style:animation-delay="{i * 140}ms"
        ></span>
      {/each}
    </span>
  </button>
{:else}
  <Button
    variant="ghost"
    size="icon-lg"
    class="bg-primary text-primary-foreground hover:bg-primary-hover hover:text-primary-foreground ms-1.5 rounded-full shadow-sm [&_svg:not([class*='size-'])]:size-5.5"
    aria-label={m.voice_speak()}
    {...tip(m.voice_speak())}
    data-testid="voice-speak"
    onclick={tap}
  >
    <Mic class="stroke-[2.25]" />
  </Button>
{/if}

<BottomSheet bind:open={explaining} label={m.voice_explain_title()} testid="voice-explain">
  <div class="flex flex-col gap-3 px-5 pt-2 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]">
    <div class="flex items-center gap-3">
      <span
        class="bg-primary/12 text-primary-text grid size-10 shrink-0 place-items-center rounded-full"
      >
        <Mic class="size-5" />
      </span>
      <h2 class="text-lg font-semibold">{m.voice_explain_title()}</h2>
    </div>
    <p data-testid="voice-explain-where">{explanation}</p>
    <p class="text-muted-foreground">
      {m.voice_explain_text_only()}
      {m.voice_explain_next()}
    </p>
    <div class="mt-2 flex justify-end gap-2">
      <Button size="lg" variant="ghost" class="px-4" onclick={() => (explaining = false)}>
        {m.voice_explain_later()}
      </Button>
      <Button size="lg" class="px-5" data-testid="voice-explain-go" onclick={go}>
        {m.voice_explain_go()}
      </Button>
    </div>
  </div>
</BottomSheet>

<style>
  .voice-bar {
    animation: voice-idle 900ms ease-in-out infinite alternate;
  }
  @keyframes voice-idle {
    to {
      transform: scaleY(0.4);
    }
  }
</style>
