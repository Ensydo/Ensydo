<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { MemberRole } from '@ensydo/kernel';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Eye from '@lucide/svelte/icons/eye';
  import Pencil from '@lucide/svelte/icons/pencil';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { m } from '#lib/i18n.js';

  /**
   * What someone may do in a shared list, as a pill that opens the choice (TZUZD20X): "Can change"
   * or "Can look", with what else can be done about them below (`children`: Make owner, Remove).
   * Without `onrole` the role is only said, and the menu holds the rest.
   */
  let {
    role,
    text,
    label,
    disabled = false,
    phone = false,
    align = 'end',
    testid,
    onrole,
    children,
  }: {
    role: MemberRole;
    /** The pill's own words, for who is no editor or viewer (the owner, a routine's watcher) */
    text?: string;
    /** Whose role it is, for screen readers */
    label: (role: string) => string;
    disabled?: boolean;
    phone?: boolean;
    align?: 'start' | 'end';
    testid: string;
    onrole?: (role: MemberRole) => void;
    children?: Snippet;
  } = $props();

  const shown = $derived(text ?? (role === 'viewer' ? m.share_can_look() : m.share_member()));
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="muted"
        size={phone ? 'touch' : 'sm'}
        class="shrink-0"
        {disabled}
        aria-label={label(shown)}
        data-testid={testid}>{shown}<ChevronDown class="size-3.5" /></Button
      >
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content {align}>
    {#if onrole}
      <DropdownMenu.RadioGroup
        value={role}
        onValueChange={(v) => v !== role && onrole(v as MemberRole)}
      >
        <DropdownMenu.RadioItem value="editor" closeOnSelect data-testid="role-editor"
          ><Pencil />{m.share_member()}</DropdownMenu.RadioItem
        >
        <DropdownMenu.RadioItem value="viewer" closeOnSelect data-testid="role-viewer"
          ><Eye />{m.share_can_look()}</DropdownMenu.RadioItem
        >
      </DropdownMenu.RadioGroup>
    {/if}
    {@render children?.()}
  </DropdownMenu.Content>
</DropdownMenu.Root>
