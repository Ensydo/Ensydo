<script lang="ts">
  import User from '@lucide/svelte/icons/user';
  import type { ComponentProps } from 'svelte';

  /**
   * The person glyph in a `neutral` Fallback, for someone without letters. (Its size is a class of
   * its own: a button or menu item around the avatar leaves its icons with one alone.)
   */
  let props: Omit<ComponentProps<typeof User>, 'class'> = $props();
</script>

<User class="size-[55%]" {...props} />
