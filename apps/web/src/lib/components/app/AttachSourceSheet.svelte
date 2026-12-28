<script lang="ts">
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Signature from '@lucide/svelte/icons/signature';
  import { onMount } from 'svelte';
  import { attachSource, chooseSource, sheetClosed } from '#lib/attach-source.svelte.js';
  import { m } from '#lib/i18n.js';
  import SheetMenu from './SheetMenu.svelte';
  import type { Snippet } from 'svelte';

  /**
   * Phones' paperclip: Files or a new drawing (attach-source.svelte.ts).
   */

  onMount(() => {
    attachSource.sheets++;
    return () => attachSource.sheets--;
  });
</script>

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
{#snippet filesIcon()}<FolderOpen />{/snippet}
{#snippet drawIcon()}<Signature />{/snippet}
<SheetMenu
  bind:open={attachSource.open}
  title={m.attach_file()}
  testid="attach-source-sheet"
  onclosed={sheetClosed}
>
  <div class="grid grid-cols-3 gap-0.5" data-testid="attach-source-tiles">
    {@render tile('attach-files', filesIcon, m.attach_files(), () => chooseSource('files'))}
    {@render tile('attach-drawing', drawIcon, m.attach_drawing(), () => chooseSource('drawing'))}
  </div>
</SheetMenu>
