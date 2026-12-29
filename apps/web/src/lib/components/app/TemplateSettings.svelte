<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Plus from '@lucide/svelte/icons/plus';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import type { ListTemplate } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import { ui } from '#lib/ui.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ListIcon from './ListIcon.svelte';
  import { SettingsGroup, SettingsRow } from './settings/index.js';

  /**
   * Settings → Templates: the list templates there are (made with "Save as template" in a list's
   * menu), to make a list from, rename or remove. The Create list dialog offers them too.
   */
  const { data, lists } = getWorkspace();
  const templates = $derived(data.view.templates);

  let renaming = $state<string | null>(null);
  let name = $state('');
  /** The name as renaming started */
  let opened = '';

  const count = (t: ListTemplate) => t.content.tasks.filter((x) => !x.fields.parent).length;

  function startRename(t: ListTemplate) {
    renaming = t.id;
    name = opened = t.name;
  }

  function finish(t: ListTemplate, save: boolean) {
    const next = name.trim();
    // (Not typed in: another device's name since stays.)
    if (save && next && next !== opened.trim() && next !== t.name) lists.renameTemplate(t, next);
    renaming = null;
  }

  function use(t: ListTemplate) {
    ui.settings = false;
    void lists.newList({
      name: '',
      template: t.id,
      icon: t.icon,
      color: t.content.color ?? null,
      tint: t.content.tint ?? null,
    });
  }
</script>

{#if !templates.length}
  <SettingsGroup>
    <SettingsRow testid="templates-empty">
      <p class="text-muted-foreground text-sm">{m.settings_templates_empty()}</p>
    </SettingsRow>
  </SettingsGroup>
{:else}
  <SettingsGroup>
    <ul class="contents" data-testid="templates">
      {#each templates as t (t.id)}
        <li class="flex min-h-13 items-center gap-2 py-2 ps-4 pe-2 row-rule">
          <ListIcon list={{ icon: t.icon, color: t.content.color ?? null, inbox: false }} />
          {#if renaming === t.id}
            <!-- svelte-ignore a11y_autofocus -->
            <input
              bind:value={name}
              autofocus
              class="border-input focus-ring h-8 min-w-0 flex-1 rounded-control border bg-transparent px-2 text-sm"
              aria-label={m.name()}
              enterkeyhint="done"
              onblur={() => finish(t, true)}
              onkeydown={(e) => {
                if (e.key === 'Enter') finish(t, true);
                else if (e.key === 'Escape') finish(t, false);
              }}
            />
            <Button variant="ghost" size="icon-sm" aria-label={m.action_save()}>
              <Check />
            </Button>
          {:else}
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate text-sm" data-testid="template-name"
                >{t.name || m.untitled()}</span
              >
              <span class="text-muted-foreground text-xs">
                {m.template_tasks({ count: count(t) })}
              </span>
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={m.template_use({ name: t.name || m.untitled() })}
              data-testid="template-use"
              onclick={() => use(t)}
            >
              <Plus />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={m.rename_template()}
              onclick={() => startRename(t)}
            >
              <Pencil />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              class="hover:text-destructive"
              aria-label={m.action_delete()}
              data-testid="template-delete"
              onclick={() => void lists.deleteTemplate(t)}
            >
              <Trash2 />
            </Button>
          {/if}
        </li>
      {/each}
    </ul>
  </SettingsGroup>
{/if}
