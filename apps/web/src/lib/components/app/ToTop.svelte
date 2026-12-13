<script lang="ts">
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import { m } from '#lib/i18n.js';
  import { reducedMotion } from '#lib/motion.svelte.js';
  import { glideScroll, stopGlide } from '#lib/scroll-motion.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * "To the top" (BOuZt1bm) and "to the bottom" (EhHzs5GI): one stack of two round buttons of the
   * islands' material at the view's bottom right, one size and look, "to the bottom" below
   * (7V1oveiy; routes/islands.css). "To the top" is there once the view is scrolled past the
   * header pill's threshold (`html[data-islands-scrolled]`) and scrolls the view back to its top:
   * a board's scrolled columns, else the view's scroller. "To the bottom" is there while at least
   * MORE_ROWS rows lie below the view (lib/islands.ts, `html[data-islands-more]`; with `bottom`,
   * which a board's view leaves off) and glides the view's scroller to its end, measured again on
   * every frame: rows far below are laid out at a placeholder's height and grow on the way
   * (scroll-motion's glideScroll).
   *
   * Phones have neither (islands.css): one button there opens both and the list's sections
   * (JumpMenu, Te60Nzzu, loaded on phones only).
   */
  let { bottom }: { bottom: boolean } = $props();
  const { shell, data } = getWorkspace();

  const toTop = (from: Element) => {
    const pane = from.closest('[data-list-pane]');
    const board = pane?.querySelector<HTMLElement>('[data-testid=board]');
    const targets = board
      ? [...board.querySelectorAll<HTMLElement>('*')].filter((el) => el.scrollTop > 0)
      : [pane?.querySelector<HTMLElement>('[data-glass-scroller]')];
    const behavior = reducedMotion() ? 'instant' : 'smooth';
    // (A glide of ours running there ends first: it would take this scroll for the list's own.)
    for (const t of targets) {
      if (!t) continue;
      stopGlide(t);
      t.scrollTo({ top: 0, behavior });
    }
  };
  const toBottom = (from: Element) => {
    const t = from.closest('[data-list-pane]')?.querySelector<HTMLElement>('[data-glass-scroller]');
    if (!t) return;
    // The rows not built yet (right after the list opened): all of them first (7wryKdl6).
    data.rowsTo(t, Infinity);
    void glideScroll(t, () => ({ top: t.scrollHeight }));
  };
</script>

<button
  type="button"
  data-islands-to-top
  data-testid="to-top"
  aria-label={m.scroll_to_top()}
  onclick={(e) => toTop(e.currentTarget)}
>
  <ArrowUp class="size-5" aria-hidden="true" />
</button>
{#if bottom}
  <button
    type="button"
    data-islands-to-bottom
    data-testid="to-bottom"
    aria-label={m.scroll_to_bottom()}
    onclick={(e) => toBottom(e.currentTarget)}
  >
    <ArrowUp class="size-5 rotate-180" aria-hidden="true" />
  </button>
{/if}
{#if shell.phone}
  {#await import('./JumpMenu.svelte') then { default: JumpMenu }}
    <JumpMenu {bottom} {toTop} {toBottom} />
  {/await}
{/if}
