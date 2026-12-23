<script lang="ts">
  import * as Avatar from '#lib/components/ui/avatar/index.js';
  import { app } from '#lib/app.svelte.js';
  import { autoPersonColor } from '#lib/colors.js';
  import { colorBg } from '#lib/lists.js';
  import { initials } from '#lib/people.js';
  import User from '@lucide/svelte/icons/user';
  import { cn } from '#lib/utils.js';
  import type { Profile } from '#lib/tasks.js';

  /**
   * Someone's avatar: their profile picture, else their letters in their colour (or initials
   * from their name or email); a person glyph on the neutral colour when there's nothing to go on. `profile` shows one that isn't saved yet (Settings' preview).
   */
  let {
    userId,
    email,
    profile: given,
    class: className = '',
    fallbackClass = '',
  }: {
    userId?: string | null;
    email: string | null;
    profile?: Profile;
    class?: string;
    fallbackClass?: string;
  } = $props();

  const profile = $derived(given ?? app.profileOf(userId));
  /** The picture failed to load: the letters take over */
  let failed = $state<string | null>(null);
  const broken = $derived(!!profile?.avatar && failed === profile.avatar);

  /** Their colour, else one of their own from their account (never the brand colour) */
  const color = $derived(profile?.color || autoPersonColor(userId || email || ''));
  const letters = $derived(
    profile?.initials?.trim().toUpperCase() || initials(profile?.name || email),
  );
  /** Nothing to make letters of (no initials, name or email): a person glyph, not a "?" */
  const unnamed = $derived(letters === '?');
</script>

<!-- A picture is always a local `data:` URL: a plain <img> paints as soon as it's decoded. bits-ui's
     Avatar starts every mount in "loading" and shows the letters until `onload` + a timeout (they
     flashed, lM92ouf6). Letters only without a picture or when it can't be shown.
     Keyed by the picture, so a new one starts over (bits-ui kept a removed picture's 'loaded'
     state). -->
{#key profile?.avatar ?? ''}
  {#if profile?.avatar?.startsWith('data:image/') && !broken}
    <Avatar.Root class={cn('size-5 shrink-0', className)}>
      <img
        src={profile.avatar}
        alt=""
        data-slot="avatar-image"
        class="aspect-square size-full rounded-full object-cover"
        onerror={() => (failed = profile?.avatar ?? null)}
      />
    </Avatar.Root>
  {:else}
    <Avatar.Root class={cn('size-5 shrink-0', className)}>
      <Avatar.Fallback
        class={cn(
          'text-tiny font-semibold',
          unnamed ? 'bg-foreground/10 text-foreground' : `${colorBg(color)} text-tint-on-text`,
          fallbackClass,
        )}
      >
        {#if unnamed}<User class="size-[55%]" data-testid="avatar-person" />{:else}{letters}{/if}
      </Avatar.Fallback>
    </Avatar.Root>
  {/if}
{/key}
