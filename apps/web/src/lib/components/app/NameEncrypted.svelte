<script lang="ts">
  import Lock from '@lucide/svelte/icons/lock';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';

  /** Under a name field (ddtwhtV0): the name is in the encrypted profile, the server can't read it. */
  let { class: className = '' }: { class?: string } = $props();
</script>

<p
  class={cn('text-muted-foreground flex items-start gap-1.5 text-xs', className)}
  data-testid="name-encrypted"
>
  <Lock class="mt-px size-3.5 shrink-0 text-success" aria-hidden="true" />
  <span>{m.name_encrypted()}</span>
</p>
