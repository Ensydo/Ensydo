<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { cleanTagName } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { colorBg } from '#lib/colors.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import { tagKey } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ColorSwatches from './ColorSwatches.svelte';
  import { SettingsGroup } from './settings/index.js';

  /**
   * Settings → Tags: every tag, to rename or recolour in one place (qmP4QQnq). A tag is text on
   * each task, so a rename rewrites every task that has it (`lists.renameTag`, the tag page's
   * own: children follow, the colour moves along, a name that exists merges the two, Undo). A
   * colour applies as it's picked, like the tag page's.
   */
  const { model, lists } = getWorkspace();
  const tags = $derived(model.tags);

  /** The tag whose row is open (by key: it stays open while its name is typed) */
  let openKey = $state<string | null>(null);
  let name = $state('');

  function toggle(tag: string) {
    if (openKey === tagKey(tag)) {
      openKey = null;
      return;
    }
    openKey = tagKey(tag);
    name = tag;
  }

  const clean = $derived(cleanTagName(name));

  async function save(tag: string) {
    openKey = null;
    if (clean && clean !== tag) await lists.renameTag(tag, clean);
  }

  async function remove(tag: string) {
    openKey = null;
    await lists.removeTag(tag);
  }
</script>

{#if !tags.length}
  <p class="text-muted-foreground px-4 text-sm" data-testid="tags-empty">
    {m.settings_tags_empty()}
  </p>
{:else}
  <SettingsGroup>
    <ul class="contents" data-testid="settings-tags">
      {#each tags as { tag, open } (tagKey(tag))}
        {@const isOpen = openKey === tagKey(tag)}
        <li class="row-rule" data-testid="settings-tag">
          <button
            type="button"
            class="flex min-h-13 w-full items-center gap-3 px-4 text-left"
            aria-expanded={isOpen}
            data-testid="settings-tag-row"
            onclick={() => toggle(tag)}
          >
            <span class={cn('size-2.5 shrink-0 rounded-full', colorBg(app.tagColor(tag)))}></span>
            <span class="min-w-0 flex-1 truncate text-sm">{tag}</span>
            <span class="text-muted-foreground text-sm tabular-nums">{open}</span>
            <ChevronRight
              class={cn(
                'text-muted-foreground size-4 shrink-0 transition-transform',
                isOpen && 'rotate-90',
              )}
            />
          </button>
          {#if isOpen}
            <form
              class="flex flex-col gap-3 px-4 pt-1 pb-4"
              onsubmit={(e) => {
                e.preventDefault();
                void save(tag);
              }}
            >
              <label class="flex flex-col gap-1 text-sm">
                {m.tag_name()}
                <input
                  bind:value={name}
                  class="border-input focus-ring h-10 rounded-control border bg-transparent px-3 text-base"
                  maxlength={64}
                  enterkeyhint="done"
                  autocapitalize="off"
                  autocomplete="off"
                  data-testid="settings-tag-name"
                />
              </label>
              <ColorSwatches
                id="settings-tag-colour"
                label={m.tag_colour()}
                value={app.tagColorPicked(tag)}
                auto={app.tagColor(tag)}
                onchange={(c) => app.setTagColor(tag, c)}
                spread
              />
              <p class="text-muted-foreground text-xs">{m.settings_tags_rename_note()}</p>
              <div class="flex flex-wrap items-center gap-2">
                <Button type="submit" disabled={!clean} data-testid="settings-tag-save">
                  {m.action_save()}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  class="text-destructive"
                  data-testid="settings-tag-remove"
                  onclick={() => void remove(tag)}
                >
                  {m.delete_tag()}
                </Button>
              </div>
            </form>
          {/if}
        </li>
      {/each}
    </ul>
  </SettingsGroup>
{/if}
