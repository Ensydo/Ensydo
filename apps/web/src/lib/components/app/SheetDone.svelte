<script lang="ts">
  import { TextButton } from '#lib/components/ui/text-button/index.js';
  import { m } from '#lib/i18n.js';

  /**
   * Done at the end of a phone sheet's title, for a sheet that saves each tap and stays open
   * (9Y3J7A58): it only closes. None on a page with a way back, nor where a pick closes the sheet.
   */
  let { onclick, testid = 'sheet-done' }: { onclick: () => void; testid?: string } = $props();

  /** Leaves the field being typed in first, which writes what it says (Safari's tap on a button doesn't) */
  function done() {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    onclick();
  }
</script>

<TextButton variant="done" data-testid={testid} onclick={done}>{m.action_done()}</TextButton>
