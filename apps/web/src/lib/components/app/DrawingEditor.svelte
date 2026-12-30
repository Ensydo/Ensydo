<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { onMount } from 'svelte';
  import { backCloses, backEntry } from '#lib/back.svelte.js';
  import type { Island } from '#lib/drawing/island.js';
  import { getLocale, m } from '#lib/i18n.js';
  import { touchOnly } from '#lib/pointer.js';
  import { holdUnsaved } from '#lib/unsaved.js';

  /**
   * The drawing editor (lib/drawing/drawings.ts opens it; XHNK3oSe,
   * /dev/draw): Excalidraw over the whole window, loaded on first open. No Save
   * button: the arrow, Back and Escape (once nothing is selected; Excalidraw's own Escape comes
   * first) close it and hand back the scene if it changed; until then `keep` gets it once the hand
   * rests (bYlq1O45). Read-only for viewers.
   */
  let {
    name,
    json,
    readOnly,
    keep,
    done,
  }: {
    name: string;
    json: Promise<string | undefined>;
    readOnly: boolean;
    keep?: (json: string) => unknown;
    done: (json: string | null) => void;
  } = $props();

  let el = $state<HTMLDivElement | null>(null);
  let island: Island | null = null;
  let loading = $state(true);
  let failed = $state(false);
  let edited = $state(false);
  let finished = false;
  let leave: (() => void) | null = null;

  const dark = () => document.documentElement.classList.contains('dark');

  /** How long the hand rests before the scene is kept, and how long at most while it never does */
  const KEEP_MS = 1500;
  const KEEP_MAX_MS = 4000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** By when it's kept (`performance.now()`); 0: nothing new to keep */
  let due = 0;
  let kept: string | null = null;
  /** A finger or button is down: writing the scene now would hold up the stroke */
  let down = false;

  function keepNow() {
    clearTimeout(timer);
    due = 0;
    if (finished || !island?.changed()) return;
    const { json } = island.scene();
    if (json === kept) return;
    kept = json;
    return keep?.(json);
  }

  function changed() {
    edited = !!island?.changed();
    // (Excalidraw says so for a moved pointer too.)
    if (!edited || !keep || finished) return;
    clearTimeout(timer);
    const at = performance.now();
    due ||= at + KEEP_MAX_MS;
    timer = setTimeout(rested, Math.min(KEEP_MS, due - at));
  }
  function rested() {
    // (Not for ever: the browser may not have said that it's up.)
    if (!down || performance.now() > due + KEEP_MAX_MS) return keepNow();
    timer = setTimeout(rested, 250);
  }

  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    const out = island?.changed() ? island.scene().json : null;
    leave?.();
    leave = null;
    done(out);
  }

  onMount(() => {
    let gone = false;
    // Back (phones, Android's Back): closes and saves, like the arrow.
    if (backCloses() || touchOnly())
      leave = backEntry(() => {
        leave = null;
        finish();
      });
    // Before Excalidraw's and the details': its own Escape (a tool, a text, a menu) first, then
    // ours deselects, then closes.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const did = island ? island.escape() : 'close';
      if (did === 'excalidraw') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (did === 'close') finish();
    };
    addEventListener('keydown', key, true);
    const press = (e: PointerEvent) => (down = e.type === 'pointerdown');
    const presses = ['pointerdown', 'pointerup', 'pointercancel'] as const;
    for (const type of presses) addEventListener(type, press, true);
    // The page hidden (a phone may end it there) or reloaded for an update: at once.
    const letGo = holdUnsaved(keepNow);
    // The app's theme, as it changes (Settings, the system's).
    const themes = new MutationObserver(() => island?.setTheme(dark() ? 'dark' : 'light'));
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    Promise.all([import('#lib/drawing/island.js'), json])
      .then(([{ mount }, scene]) => {
        if (gone || !el) return;
        island = mount(el, {
          json: scene,
          theme: dark() ? 'dark' : 'light',
          readOnly,
          lang: getLocale() === 'de' ? 'de-DE' : undefined,
          onchange: changed,
        });
        loading = false;
      })
      // A file that isn't a drawing (mount throws) shows the same as one that didn't load.
      .catch(() => {
        loading = false;
        failed = true;
      });
    return () => {
      gone = true;
      letGo();
      removeEventListener('keydown', key, true);
      for (const type of presses) removeEventListener(type, press, true);
      themes.disconnect();
      // Closed from outside (another drawing opened, the app left): as by the arrow.
      finish();
      island?.destroy();
    };
  });
</script>

<!-- pointer-events: the menu that opened it (Attach → Drawing) keeps the page's off while it fades
     out; the first stroke must still draw (wVmBOEc3). -->
<div
  class="bg-background text-foreground pointer-events-auto fixed inset-0 z-(--z-editor) flex flex-col pt-safe-top"
  role="dialog"
  aria-modal="true"
  aria-label={name}
  data-testid="drawing-editor"
>
  <div class="flex h-12 shrink-0 items-center gap-1 border-b px-1">
    <button
      type="button"
      class="hover:bg-accent grid size-10 place-items-center rounded-full"
      aria-label={readOnly ? m.drawing_close() : m.drawing_save_close()}
      onclick={finish}
      data-testid="drawing-back"><ArrowLeft class="size-5" /></button
    >
    <div class="min-w-0 flex-1 truncate px-1 text-sm font-medium">
      {name.replace(/\.excalidraw$/i, '')}
    </div>
    <div class="text-muted-foreground px-3 text-xs" data-testid="drawing-state">
      {readOnly ? m.drawing_view_only() : edited ? m.drawing_saves_on_close() : ''}
    </div>
  </div>
  <div class="relative min-h-0 flex-1 pb-safe-bottom">
    <div bind:this={el} class="absolute inset-0"></div>
    {#if loading}
      <div class="text-muted-foreground absolute inset-0 grid place-items-center">
        <LoaderCircle class="size-6 animate-spin" aria-label={m.drawing_loading()} />
      </div>
    {:else if failed}
      <div
        class="text-muted-foreground absolute inset-0 grid place-items-center p-6 text-center text-sm"
        role="alert"
      >
        {m.drawing_load_failed()}
      </div>
    {/if}
  </div>
</div>
