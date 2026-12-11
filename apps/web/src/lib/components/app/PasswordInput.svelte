<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import Eye from '@lucide/svelte/icons/eye';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import { m } from '#lib/i18n.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';

  /**
   * A password or passphrase field with a show/hide toggle: with it, sign-up needs no repeat
   * field (a typo can be seen, and password managers generate the password anyway).
   */
  let {
    value = $bindable(''),
    ref = $bindable(null),
    class: className,
    ...rest
  }: Omit<HTMLInputAttributes, 'type' | 'value' | 'files'> & {
    value?: string;
    ref?: HTMLInputElement | null;
  } = $props();
  let shown = $state(false);
</script>

<div class="relative">
  <Input
    {...rest}
    type={shown ? 'text' : 'password'}
    class={['pe-10', className]}
    bind:value
    bind:ref
  />
  <Button
    type="button"
    variant="ghost"
    size="icon"
    class="text-muted-foreground absolute inset-y-0 end-0 h-full"
    aria-label={shown ? m.password_hide() : m.password_show()}
    aria-pressed={shown}
    disabled={rest.disabled}
    onclick={() => (shown = !shown)}
  >
    {#if shown}<EyeOff />{:else}<Eye />{/if}
  </Button>
</div>
