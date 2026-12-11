<script lang="ts">
  import Camera from '@lucide/svelte/icons/camera';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Images from '@lucide/svelte/icons/images';
  import ScanText from '@lucide/svelte/icons/scan-text';
  import Signature from '@lucide/svelte/icons/signature';
  import { onMount } from 'svelte';
  import { attachSource, chooseSource, sheetClosed, took } from '#lib/attach-source.svelte.js';
  import { m } from '#lib/i18n.js';
  import SheetMenu from './SheetMenu.svelte';
  import type { Snippet } from 'svelte';

  /**
   * The Android app's paperclip: where the files come from (attach-source.svelte.ts), or a new
   * drawing. On the web, phones' paperclip: Files or Drawing.
   */

  let camera = $state<HTMLInputElement | null>(null);

  onMount(() => {
    attachSource.sheets++;
    return () => attachSource.sheets--;
  });
</script>

<!-- Capacitor opens the camera app for `capture` (BridgeWebChromeClient). -->
<input
  bind:this={camera}
  type="file"
  accept="image/*"
  capture="environment"
  class="hidden"
  data-testid="attach-camera-input"
  onchange={(e) => {
    const files = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = '';
    took(files);
  }}
  oncancel={() => took([])}
/>
<!-- Tiles, as the task menu's Add group has them (Eph3UIMY); labels wrap rather than cut -->
{#snippet tile(testid: string, icon: Snippet, text: string, onclick: () => void)}
  <button
    type="button"
    class="active:bg-accent rounded-surface flex min-w-0 flex-col items-center justify-center gap-1 px-1 py-2.5 text-center text-xs leading-tight [&_svg]:size-6 [&_svg]:text-foreground/75"
    data-testid={testid}
    {onclick}
  >
    {@render icon()}
    <span class="text-muted-foreground max-w-full text-balance">{text}</span>
  </button>
{/snippet}
{#snippet camIcon()}<Camera />{/snippet}
{#snippet photosIcon()}<Images />{/snippet}
{#snippet filesIcon()}<FolderOpen />{/snippet}
{#snippet scanIcon()}<ScanText />{/snippet}
{#snippet drawIcon()}<Signature />{/snippet}
<SheetMenu
  bind:open={attachSource.open}
  title={m.attach_file()}
  testid="attach-source-sheet"
  onclosed={sheetClosed}
>
  <div class="grid grid-cols-3 gap-0.5" data-testid="attach-source-tiles">
    {#if attachSource.native}
      {@render tile('attach-camera', camIcon, m.attach_camera(), () => {
        chooseSource('camera');
        camera?.click();
      })}
      {@render tile('attach-photos', photosIcon, m.attach_photos(), () => chooseSource('photos'))}
    {/if}
    {@render tile('attach-files', filesIcon, m.attach_files(), () => chooseSource('files'))}
    {#if attachSource.scan}
      {@render tile('attach-scan', scanIcon, m.attach_scan(), () => chooseSource('scan'))}
    {/if}
    {#if attachSource.draw}
      {@render tile('attach-drawing', drawIcon, m.attach_drawing(), () => chooseSource('drawing'))}
    {/if}
  </div>
</SheetMenu>
