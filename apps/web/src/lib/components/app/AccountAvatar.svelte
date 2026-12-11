<script lang="ts">
  import { app, type SyncState } from '#lib/app.svelte.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { sendFeedback } from '#lib/send-feedback.svelte.js';
  import { cn } from '#lib/utils.js';
  import MemberAvatar from './MemberAvatar.svelte';
  import SyncIcon from './SyncIcon.svelte';
  import MonitorSmartphone from '@lucide/svelte/icons/monitor-smartphone';

  /**
   * Your picture with the sync state as a badge (bottom right): grey when synced, spinning, red
   * when offline or failed (when Sync left the rail), and a dot
   * top right while something new waits (always there, also while the badge shows). Round like every avatar (the letters were a squircle
   * while a picture was round). `surface`: what's around it, for the rings that cut the
   * badges out of the picture. `badge={false}` where a line beside the picture already says the
   * sync state (drawer, phone menu, account card): two sync icons that close looked odd (f0ZVDT9R), so the badge stays only where the picture stands alone (rail).
   */
  let {
    sync,
    size = 'md',
    surface = 'sidebar',
    testid = 'sync-badge',
    badge = true,
  }: {
    sync: SyncState;
    size?: 'sm' | 'md' | 'lg';
    surface?: 'sidebar' | 'popover';
    testid?: string;
    badge?: boolean;
  } = $props();

  const email = $derived(app.me?.email ?? '');
  const ring = $derived(surface === 'popover' ? 'ring-popover' : 'ring-sidebar');
  /**
   * One dot, whatever it's for: a new version waits, the team
   * answered your feedback, new feedback in an admin's inbox. Each one's item in the menu has a
   * dot of its own.
   */
  const dot = $derived(
    !!feedback.update || sendFeedback.unread > 0 || (app.me?.feedback?.new ?? 0) > 0,
  );
</script>

<span class="relative shrink-0">
  {#if app.local}
    <!-- No account: a device, not a "?" for a person nobody named. -->
    <span
      class={cn(
        'bg-foreground/10 text-foreground flex items-center justify-center rounded-full',
        size === 'lg'
          ? 'size-10 [&_svg]:size-5'
          : size === 'sm'
            ? 'size-7 [&_svg]:size-3.5'
            : 'size-8 [&_svg]:size-4',
      )}
      data-testid="local-avatar"
    >
      <MonitorSmartphone />
    </span>
  {:else}
    <MemberAvatar
      userId={app.me?.id}
      {email}
      class={size === 'lg' ? 'size-10' : size === 'sm' ? 'size-7' : 'size-8'}
      fallbackClass={cn('font-medium', size === 'lg' ? 'text-sm' : 'text-xs')}
    />
  {/if}
  <!-- Something new in the account menu (a new version, a reply to your feedback). -->
  {#if dot}
    <span
      class={cn(
        // Top right, always: it keeps its corner while the sync badge comes and goes
        'bg-primary absolute -end-0.5 -top-0.5 size-2.5 rounded-full ring-2',
        ring,
      )}
      data-testid="avatar-dot"
    ></span>
  {/if}
  <!-- Local mode: nothing syncs, so no badge. Small (the rail's head button, the name beside it), it sits
       bottom right, so the notification dot keeps the top right corner. -->
  {#if badge && !app.local}
    <span
      class={cn(
        'absolute flex items-center justify-center rounded-full ring-2',
        size === 'sm' ? '-end-1.5 -bottom-1 size-[15px]' : '-end-1.5 -bottom-1.5 size-4.5',
        ring,
        sync === 'offline' || sync === 'error'
          ? 'bg-destructive text-white [&_svg]:text-current!'
          : [
              surface === 'popover' ? 'bg-popover' : 'bg-sidebar',
              sync === 'syncing' ? 'text-foreground' : 'text-muted-foreground',
            ],
      )}
      data-testid={testid}
      data-state={sync}
      aria-hidden="true"
    >
      <SyncIcon
        state={sync}
        class={cn(size === 'sm' ? 'size-2.5' : 'size-3', '[stroke-width:2.4]')}
      />
    </span>
  {/if}
</span>
