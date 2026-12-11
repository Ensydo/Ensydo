<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { navItems } from '#lib/mobile-nav/items.svelte.js';
  import { SLOT_COUNT } from '#lib/mobile-nav/bar-slots.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { SettingsGroup, SettingsRow, SettingsSelect } from './index.js';

  /**
   * The phone bar (iaCy6q3W): what its four places open (a
   * smart view, a list, a saved filter, a tool, or Search; Browse stays). On this device. Picking
   * what another place holds swaps the two (bar-slots.svelte.ts `setSlot`).
   */
  const { nav, data } = getWorkspace();
  // (The bar's own items, for the same choices with the same names.)
  const items = navItems({
    get tool() {
      return nav.tool;
    },
    get current() {
      return nav.current ?? '';
    },
    get inboxId() {
      return data.view.inbox?.id ?? null;
    },
    get view() {
      return data.view;
    },
    sections: [],
    missed: 0,
    listName: '',
    ontasks: () => {},
    onselect: () => {},
    onsearch: () => {},
    onopentask: () => {},
  });
  const slots = Array.from({ length: SLOT_COUNT }, (_, i) => i);
</script>

<SettingsGroup
  title={m.settings_bottom_bar()}
  desc={m.settings_bottom_bar_desc()}
  note={m.settings_this_device()}
  testid="settings-bottom-bar"
>
  {#each slots as i (i)}
    <SettingsRow label={m.settings_bar_slot({ n: i + 1 })} for="bar-slot-{i}">
      <SettingsSelect
        id="bar-slot-{i}"
        testid="bar-slot-{i}"
        value={items.placeValues[i] ?? ''}
        shown={items.slotItems[i]?.label}
        options={items.slotChoices}
        onchange={(v) => items.setPlace(i, v)}
      />
    </SettingsRow>
  {/each}
</SettingsGroup>
