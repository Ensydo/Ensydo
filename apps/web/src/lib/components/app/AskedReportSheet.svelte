<script lang="ts">
  import { MediaQuery } from 'svelte/reactivity';
  import { askedReports } from '#lib/asked-report.svelte.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { m } from '#lib/i18n.js';
  import AskedReportBody from './AskedReportBody.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import { PHONE } from '#lib/breakpoints.js';

  /**
   * "Send a report?" (8hkzzCvi): opened from Send report on the crash
   * toast, with diagnostics off (AskedReportBody says the rest). A sheet on phones, a dialog on
   * desktops (as Send feedback).
   */
  const phone = new MediaQuery(PHONE, false);
  const close = () => askedReports.dismiss();
</script>

{#if phone.current}
  <BottomSheet
    bind:open={() => askedReports.sheet, (o) => !o && close()}
    label={m.report_title()}
    testid="asked-report-sheet"
  >
    <div
      class="flex min-h-0 flex-col gap-3 overflow-y-auto px-5 pt-1 pb-[calc(env(safe-area-inset-bottom)+1rem)]"
    >
      <h2 class="text-lg font-semibold">{m.report_title()}</h2>
      <AskedReportBody layout="sheet" />
    </div>
  </BottomSheet>
{:else}
  <Dialog.Root open={askedReports.sheet} onOpenChange={(o) => !o && close()}>
    <Dialog.Content
      class="max-h-[92dvh] overflow-y-auto sm:max-w-md"
      data-testid="asked-report-sheet"
    >
      <Dialog.Header>
        <Dialog.Title>{m.report_title()}</Dialog.Title>
      </Dialog.Header>
      <AskedReportBody layout="dialog" />
    </Dialog.Content>
  </Dialog.Root>
{/if}
