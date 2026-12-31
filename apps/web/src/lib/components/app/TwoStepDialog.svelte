<script lang="ts">
  import type { Snippet } from 'svelte';
  import Check from '@lucide/svelte/icons/check';
  import X from '@lucide/svelte/icons/x';
  import { renderSVG } from 'uqr';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Steps } from '#lib/components/ui/steps/index.js';
  import { copyLink } from '#lib/copy.svelte.js';
  import { m } from '#lib/i18n.js';
  import { motionIn, preset } from '#lib/motion/runtime/transitions.js';
  import { touchOnly } from '#lib/pointer.js';
  import type { TwoStepFlow } from '#lib/two-step-flow.svelte.js';
  import CodeInput from './auth/CodeInput.svelte';
  import ReauthForm from './ReauthForm.svelte';

  /**
   * Setting up two-factor authentication, over Settings (RIDkUjjh): one thing per step, all steps in
   * one size, the buttons always at the same place. What it does is in two-step-flow.svelte.ts.
   * On phones it fills the screen and leads with opening the authenticator app: nobody can scan the
   * screen they hold.
   */
  let { flow }: { flow: TwoStepFlow } = $props();

  let title = $state<HTMLElement | null>(null);
  let scroller = $state<HTMLElement | null>(null);
  let copied = $state(false);
  let checking = $state(false);

  const words = $derived(
    {
      confirm: [m.reauth_title(), m.reauth_desc()],
      scan: [m.two_step_scan(), m.two_step_scan_desc()],
      type: [m.two_step_type(), m.two_step_type_desc()],
      code: [m.two_step_code(), m.two_step_code_desc()],
      codes: [
        m.two_step_codes_title(),
        flow.renewing ? m.two_step_codes_new_desc() : m.two_step_codes_desc(),
      ],
    }[flow.view],
  );
  // Dark on white in both themes: phone cameras read that best (as DeviceLinkPanel).
  const qr = $derived(flow.setup ? renderSVG(flow.setup.uri, { border: 2 }) : '');
  /** The key in groups of four, easier to type */
  const shownKey = $derived(flow.setup?.secret.replace(/(.{4})/g, '$1 ').trim() ?? '');

  // Each step starts at its top, on its title (a screen reader reads it) or in its field.
  const typing = $derived(flow.view === 'code' || flow.view === 'confirm');
  $effect(() => {
    void flow.view;
    copied = false;
    scroller?.scrollTo(0, 0);
    if (!typing) return title?.focus({ preventScroll: true });
    // (After the focus trap, which gave it to the X as the last step's field went.)
    const frame = requestAnimationFrame(() =>
      scroller?.querySelector<HTMLElement>('input[autofocus]')?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  });

  async function copy(text: string) {
    copied = await copyLink(text);
  }
</script>

{#snippet openApp(variant: 'default' | 'outline')}
  <Button {variant} wrap href={flow.setup?.uri} data-testid="two-step-open-app"
    >{m.two_step_open_app()}</Button
  >
{/snippet}

{#snippet back(label: string)}
  <Button
    variant="ghost"
    disabled={!flow.closable || checking}
    onclick={() => flow.back()}
    data-testid="two-step-back">{label}</Button
  >
{/snippet}

{#snippet copyLabel(label: string)}
  {#if copied}<Check />{m.two_step_copied()}{:else}{label}{/if}
{/snippet}

<Dialog.Root
  bind:open={
    () => flow.open,
    (open) => {
      if (!open && !checking) flow.close();
    }
  }
  onBack={(outside) => {
    // (Something opened from outside: all of it closes, unless there are codes to save.)
    if (outside) flow.close();
    else if (!checking) flow.back();
    return flow.open ? 'stay' : undefined;
  }}
  onOpenChangeComplete={(open) => {
    if (!open) flow.forget();
  }}
>
  <Dialog.Content
    variant="steps"
    showCloseButton={false}
    interactOutsideBehavior="ignore"
    escapeKeydownBehavior={flow.closable && !checking ? 'close' : 'ignore'}
    onOpenAutoFocus={(e) => {
      e.preventDefault();
      if (!typing) title?.focus({ preventScroll: true });
    }}
    onCloseAutoFocus={(e) => {
      // Set up, which opened it, is Manage by now.
      const row = document.getElementById('two-step-row');
      if (!row) return;
      e.preventDefault();
      row.focus();
    }}
    data-testid="two-step-dialog"
    data-view={flow.view}
  >
    <div class="shrink-0 px-6 pt-4">
      <div class="flex min-h-control-bar items-center justify-between gap-3">
        {#if flow.step}
          <Steps step={flow.step} of={3} label={m.sync_flow_step({ n: flow.step, of: 3 })} />
        {:else}
          <span class="text-muted-foreground text-meta">{m.two_step()}</span>
        {/if}
        {#if flow.view !== 'codes'}
          <Button
            variant="muted"
            size="icon-bar"
            class="-me-2"
            aria-label={m.settings_close()}
            disabled={!flow.closable || checking}
            onclick={() => flow.close()}
            data-testid="two-step-close"><X /></Button
          >
        {/if}
      </div>
    </div>
    <!-- Scrolls when the text is large or the window low. The slide stays inside the clip: no
         sideways scroll. -->
    <div bind:this={scroller} class="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div class="flex flex-1 flex-col overflow-x-clip" data-clips>
        {#key flow.view}
          <div
            class="flex flex-1 flex-col gap-5 px-6 pt-3 pb-6"
            in:motionIn={{ preset: preset('step', { side: flow.forward ? 'right' : 'left' }) }}
          >
            <Dialog.Header>
              <Dialog.Title variant="step" bind:ref={title} tabindex={-1} class="outline-none"
                >{words[0]}</Dialog.Title
              >
              <Dialog.Description>{words[1]}</Dialog.Description>
            </Dialog.Header>

            {#if flow.view === 'confirm'}
              <div class="flex flex-col gap-3" data-testid="two-step-confirm">
                <ReauthForm
                  bind:busy={checking}
                  disabled={!flow.asking}
                  autofocus
                  onconfirmed={() => flow.answer(true)}
                />
              </div>
              {@render foot(cancel)}
            {:else if flow.view === 'scan'}
              <div class="flex flex-1 flex-col items-center justify-center gap-3">
                {#if touchOnly()}{@render openApp('default')}{/if}
                <div
                  class="aspect-square w-48 max-w-full overflow-hidden rounded-surface bg-white [&>svg]:size-full"
                  role="img"
                  aria-label={m.two_step_qr()}
                  data-testid="two-step-qr"
                >
                  <!-- eslint-disable-next-line svelte/no-at-html-tags -- uqr's SVG of the server's otpauth URI -->
                  {@html qr}
                </div>
                <Button variant="link" onclick={() => flow.go('type')} data-testid="two-step-type"
                  >{m.two_step_no_scan()}</Button
                >
              </div>
              {@render foot(scanFoot)}
            {:else if flow.view === 'type'}
              <div class="flex flex-1 flex-col items-center justify-center gap-3">
                <code
                  class="bg-muted w-full rounded-control px-3 py-2.5 text-center font-mono text-sm text-balance break-words select-all"
                  data-testid="two-step-key">{shownKey}</code
                >
                <div class="flex flex-wrap justify-center gap-2">
                  <Button variant="outline" onclick={() => void copy(flow.setup!.secret)}
                    >{@render copyLabel(m.two_step_copy_key())}</Button
                  >
                  <!-- An authenticator app on this computer takes the key this way. -->
                  {@render openApp('outline')}
                </div>
                <Button variant="link" onclick={() => flow.back()}
                  >{m.two_step_scan_instead()}</Button
                >
              </div>
              {@render foot(typeFoot)}
            {:else if flow.view === 'code'}
              <form
                class="flex flex-1 flex-col gap-5"
                onsubmit={(e) => {
                  e.preventDefault();
                  void flow.turnOn();
                }}
              >
                <div class="flex flex-col gap-2">
                  <Label for="two-step-code" class="sr-only">{m.two_step_login_label()}</Label>
                  <CodeInput
                    id="two-step-code"
                    bind:value={flow.code}
                    disabled={flow.busy}
                    autofocus
                    testid="two-step-code"
                  />
                  {#if flow.error}<p class="text-destructive text-sm" role="alert">
                      {flow.error}
                    </p>{/if}
                </div>
                {@render foot(codeFoot)}
              </form>
            {:else}
              <div class="flex flex-1 flex-col gap-4" data-testid="two-step-codes">
                <!-- In very large text one column: a code never breaks. -->
                <div class="@container">
                  <ol
                    class="bg-muted grid gap-2 @3xs:grid-cols-2 rounded-control px-2 py-4 text-center font-mono text-sm whitespace-nowrap"
                  >
                    {#each flow.codes as c (c)}<li>{c}</li>{/each}
                  </ol>
                </div>
                <div class="flex flex-col">
                  <Label wrap class="min-h-control">
                    <Checkbox
                      bind:checked={flow.kept}
                      aria-invalid={flow.untold && !flow.kept}
                      aria-describedby={flow.untold && !flow.kept ? 'two-step-untold' : undefined}
                      data-testid="two-step-kept"
                    />{m.two_step_codes_kept()}
                  </Label>
                  {#if flow.untold && !flow.kept}<p
                      id="two-step-untold"
                      class="text-destructive text-sm"
                      role="alert"
                    >
                      {m.two_step_codes_tick()}
                    </p>{/if}
                </div>
              </div>
              {@render foot(codesFoot)}
            {/if}
          </div>
        {/key}
      </div>
    </div>
  </Dialog.Content>
</Dialog.Root>

{#snippet foot(buttons: Snippet)}
  <!-- At the bottom at every step; side by side on phones too, each half -->
  <div class="mt-auto flex justify-end gap-2 max-sm:*:flex-1">{@render buttons()}</div>
{/snippet}
{#snippet cancel()}{@render back(m.action_cancel())}{/snippet}
{#snippet scanFoot()}
  {@render back(m.action_cancel())}
  {@render next(touchOnly() ? 'outline' : 'default')}
{/snippet}
{#snippet typeFoot()}
  {@render back(m.action_back())}
  {@render next('default')}
{/snippet}
{#snippet next(variant: 'default' | 'outline')}
  <Button {variant} onclick={() => flow.go('code')} data-testid="two-step-next"
    >{m.two_step_next()}</Button
  >
{/snippet}
{#snippet codeFoot()}
  {@render back(m.action_back())}
  <Button type="submit" disabled={flow.busy || flow.code.length !== 6}
    >{m.two_step_turn_on()}</Button
  >
{/snippet}
{#snippet codesFoot()}
  <Button variant="outline" onclick={() => void copy(flow.codes.join('\n'))}
    >{@render copyLabel(m.two_step_copy_codes())}</Button
  >
  <Button onclick={() => flow.finish()} data-testid="two-step-codes-done">{m.action_done()}</Button>
{/snippet}
