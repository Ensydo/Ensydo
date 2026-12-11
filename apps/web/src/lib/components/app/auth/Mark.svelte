<script lang="ts">
  import mark from '../../../../../static/favicon.svg?raw';

  /**
   * The app's mark on the screens before the app, drawn inline: going from one screen to the next
   * never shows a frame without it (an <img> waited for its file, then for decoding).
   */
  let { size = 44 }: { size?: number } = $props();
  // Its gradient, clip and mask IDs, its own on the page.
  const uid = $props.id();
  const svg = mark.replace(/(id="|url\(#)eh/g, `$1eh-${uid}-`);
</script>

<span
  class="block shrink-0 [&>svg]:size-full"
  style:width="{size}px"
  style:height="{size}px"
  aria-hidden="true"
>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- the app's own mark (static/favicon.svg) -->
  {@html svg}
</span>
