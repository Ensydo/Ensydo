<script lang="ts">
  import { onMount } from 'svelte';
  import TwoStepDialog from '#lib/components/app/TwoStepDialog.svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { TwoStepFlow } from '#lib/two-step-flow.svelte.js';

  /**
   * The two-factor setup (RIDkUjjh) on made-up data: the real dialog and its real steps, only the
   * server's answers are the lab's. Any six digits turn it on, 000000 is a wrong code.
   */

  const later = () => new Promise((r) => setTimeout(r, 400));
  const codes = (word: string) => Array.from('abcdefghij', (c) => `${word}${c}-${c.repeat(5)}`);
  let on = $state(false);
  let dark = $state(false);

  const flow = new TwoStepFlow(
    {
      start: async () => ({
        secret: 'DEMODEMODEMODEMODEMODEMODEMODEMO',
        uri: 'otpauth://totp/Ensydo:ada@example.com?secret=DEMODEMODEMODEMODEMODEMODEMODEMO&issuer=Ensydo',
      }),
      confirm: async (code) => {
        await later();
        return code === '000000' ? 'wrong_code' : { codes: codes('demo') };
      },
      renew: async () => codes('new'),
      isOn: async () => on,
    },
    () => (on = true),
  );

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    dark = document.documentElement.classList.contains('dark');
  });

  function theme(next: boolean) {
    dark = next;
    document.documentElement.classList.toggle('dark', next);
  }
</script>

<svelte:head><title>Two-factor setup lab</title></svelte:head>

<div class="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6">
  <p class="text-lg font-medium">Two-factor authentication: {on ? 'on' : 'off'}</p>
  <p class="text-muted-foreground text-sm">
    Any six digits turn it on; 000000 is a wrong code. Nothing here reaches a server.
  </p>
  <div class="flex flex-wrap gap-2">
    <Button onclick={() => void flow.start()} data-testid="lab-start">Set up</Button>
    <Button variant="outline" onclick={() => void flow.renew()} data-testid="lab-renew"
      >New backup codes</Button
    >
    <Button variant="outline" onclick={() => theme(!dark)}>{dark ? 'Light' : 'Dark'}</Button>
  </div>
  {#if flow.error && !flow.open}<p class="text-destructive text-sm">{flow.error}</p>{/if}
</div>

<TwoStepDialog {flow} />
