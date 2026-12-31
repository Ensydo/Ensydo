<script lang="ts">
  import { buyAgain, oftenBought } from '@ensydo/kernel';
  import Plus from '@lucide/svelte/icons/plus';
  import { untrack } from 'svelte';
  import { whenIdle } from '#lib/calm.js';
  import { Chip } from '#lib/components/ui/chip/index.js';
  import { m } from '#lib/i18n.js';
  import { reportError } from '#lib/report.js';
  import type { List } from '#lib/tasks.js';
  import { revealTask } from '#lib/workspace/actions.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * "You often buy" at a shopping list's end (MwduwHc4): what was ticked off here again and again
   * and isn't on it now. A tap puts it back under its group. From this list's own history only.
   */
  let { list }: { list: List } = $props();
  const { data, shell } = getWorkspace();

  let often = $state.raw<{ list: string; titles: string[] }>({ list: '', titles: [] });
  const titles = $derived(often.list === list.id ? often.titles : []);

  // What it goes by: what's on the list, and how much is done. Anything else that changes (a
  // move, a new order, a note) reads nothing again.
  const by = $derived(
    JSON.stringify([list.id, list.done.length, list.open.map((t) => t.title).sort()]),
  );
  // Read again after that, once nothing else is to do.
  $effect(() => {
    void by;
    const id = untrack(() => list.id);
    let gone = false;
    whenIdle(() => {
      const engine = gone ? null : data.reader();
      if (!engine) return;
      oftenBought(engine, id).then(
        (titles) => {
          if (!gone) often = { list: id, titles };
        },
        (err: unknown) => reportError('often bought', err),
      );
    });
    return () => (gone = true);
  });

  async function add(title: string) {
    // Gone from here with the tap, not only once it's stored and read again.
    often = { ...often, titles: often.titles.filter((t) => t !== title) };
    const { id } = list;
    const item = await data.edit(() => buyAgain(data.engine(), id, title));
    if (item) revealTask(item);
  }
</script>

{#if titles.length}
  <section class="mt-6 px-2" aria-labelledby="often-bought" data-testid="often-bought">
    <h2 id="often-bought" class="settings-title mb-2">{m.often_bought()}</h2>
    <div class="flex flex-wrap gap-2">
      {#each titles as title (title)}
        <Chip
          look="fill"
          touch={shell.phone}
          aria-label={m.often_bought_add({ name: title })}
          onclick={() => void add(title)}
        >
          <Plus /><span class="truncate">{title}</span>
        </Chip>
      {/each}
    </div>
  </section>
{/if}
