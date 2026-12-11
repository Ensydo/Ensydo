<script lang="ts">
  import { Button } from '#lib/components/ui/button/index.js';
  import { ui } from '#lib/ui.svelte.js';
  import type { SettingsSection } from './section-ids.js';

  /**
   * A line at a page's top leading to a neighbouring section that's easily mistaken for it
   * (Assist ⇄ External access, K3ehW9jX).
   */
  let { text, to, label }: { text: string; to: SettingsSection; label: string } = $props();
</script>

<p class="text-muted-foreground text-sm max-sm:px-4" data-testid="settings-see-also">
  {text}
  <Button
    variant="link"
    size="sm"
    class="h-auto p-0 text-sm"
    data-testid="settings-see-also-{to}"
    onclick={() => (ui.settingsSection = to)}>{label}</Button
  >
</p>
