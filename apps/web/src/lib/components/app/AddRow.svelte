<script lang="ts">
  import { named } from '#lib/named.js';
  import { takesRoutine } from '#lib/areas.svelte.js';
  import Plus from '@lucide/svelte/icons/plus';
  import type { Snippet } from 'svelte';
  import { NOTE_MARK } from '#lib/checkbox.js';
  import { hidesElsewhere } from '#lib/add-rows.js';
  import NoteMark from './NoteMark.svelte';
  import Sprout from '@lucide/svelte/icons/sprout';
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import { tips } from '#lib/tips.svelte.js';
  import { addKey } from '#lib/add-key.svelte.js';
  import { AddButton, AddLine } from '#lib/components/ui/add-button/index.js';
  import { Kbd } from '#lib/components/ui/kbd/index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * "Add a task to <section or list>" at the end of a list's part (desktop): one line that looks like
   * its next empty row, the + under the checkboxes, the words under the titles; a click anywhere on
   * it adds one (2JC2PLrP). Note, and Routine in a list without one, are at its right end. T beside
   * the words until it's been used a few times (lib/add-key). One line shows at a time (layout.css
   * [data-add-row]): the part under the pointer's, else the one of the tasks without a section. It
   * always keeps its room, so nothing moves as it fades in and out; of a row's height it reaches
   * into the gap above the next heading, so the room it keeps under a section isn't a gap
   * (`roomy`: no heading follows, it keeps all of it). While something is dragged none shows, in
   * the same room; nor while the new task it opened is being written (`adding`, 9cy4QWb8: it stays
   * hidden, in its room, rather than going on below the card).
   */
  let {
    label: ownLabel,
    section,
    place = true,
    fallback = false,
    adding = false,
    roomy = false,
    text,
    testid = 'add-row',
    onopen,
  }: {
    /** For screen readers: what it adds, where that isn't a task ("Add a routine to Home") */
    label?: string;
    /** The section or group it adds to ("Add a task to Groceries"); without one, the list */
    section?: string;
    /** Its name reads as a place; "Later", "No date" don't: only screen readers hear those */
    place?: boolean;
    /** Shown while the pointer is over no other part (the tasks without a section) */
    fallback?: boolean;
    /** A new task is being written in its part (in place, not over the page) */
    adding?: boolean;
    /** What comes after it isn't a heading with a gap of its own */
    roomy?: boolean;
    /** What it says, when it adds something else than a task (Routines: "Add a routine") */
    text?: string;
    /** Today's and a list's Routines: `habit-add-row` (not a task's Add a task, as tips anchor on) */
    testid?: string;
    /** `kind`: Note picked; a card opened at once takes it from addBar.withKind too */
    onopen: (kind?: 'note') => void;
  } = $props();

  const { drag, nav, addBar, data, filter, habits } = getWorkspace();
  /** (1Gbh2nbZ) A notebook and the Notes view add notes */
  const notes = $derived(nav.notesOnly);
  /** The place it names: the Inbox and a view of several lists go without */
  const to = $derived(section ?? (nav.list && !nav.list.inbox ? nav.list.name : undefined));
  const adds = (name?: string) =>
    notes
      ? name
        ? m.add_note_to({ name })
        : m.add_note()
      : name
        ? m.add_to_section({ name })
        : m.add_task();
  const says = $derived(text ?? adds(place ? to : undefined));
  const key = $derived(text ? undefined : notes ? 'N' : 'T');
  /**
   * (brA9mCfX) A task's add row has Note too, and
   * Routine on the list's own row (`fallback`) while it has no routines: its first one starts here,
   * later ones in its Routines part.
   */
  const kinds = $derived(!text && !notes);
  const routineList = $derived.by(() => {
    const l = nav.list;
    if (!kinds || !fallback || !l || !takesRoutine(l)) return null;
    if (filter.hiddenKinds.has('habit') || data.view.habits.some((h) => h.listId === l.id))
      return null;
    return l;
  });
  function open(kind?: 'note') {
    // Added with the mouse: N does it from anywhere (tips.svelte.ts).
    tips.slow('add-key');
    addBar.withKind(kind, () => onopen(kind));
  }
</script>

<AddLine
  data-add-row
  data-kinds={kinds || undefined}
  data-roomy={roomy || undefined}
  data-fallback={fallback || undefined}
  {@attach fallback && hidesElsewhere}
  data-dragging={drag.dragging || undefined}
  data-adding={adding || undefined}
  data-testid={testid}
>
  <AddButton
    look="line"
    aria-label={ownLabel ?? text ?? adds(to)}
    data-testid={text ? 'add-row-routine' : notes ? 'add-row-note' : 'add-row-task'}
    {...tip(text ? undefined : notes ? m.new_note() : m.new_task(), key)}
    onclick={() => open()}
  >
    <Plus aria-hidden="true" />
    <span class="truncate">{says}</span>
    {#if addKey.hint && key}<Kbd variant="quiet" class="pointer-coarse:hidden">{key}</Kbd>{/if}
  </AddButton>
  {#if kinds}{@render extra(
      m.add_kind_note(),
      'N',
      noteMark,
      () => open('note'),
      'add-row-note',
    )}{/if}
  {#if routineList}{@const l = routineList}{@render extra(
      m.add_kind_habit(),
      undefined,
      routineMark,
      () => habits.create(l.id),
      'add-row-routine',
    )}{/if}
</AddLine>

{#snippet extra(
  name: string,
  key: string | undefined,
  icon: Snippet,
  onclick: () => void,
  testid: string,
)}
  <AddButton
    look="extra"
    aria-label={named(name, section)}
    data-testid={testid}
    {...tip(name, key)}
    {onclick}
  >
    {@render icon()}<span>{name}</span>
  </AddButton>
{/snippet}

{#snippet noteMark()}<NoteMark class="size-3.5 group-hover/add:text-foreground" />{/snippet}
{#snippet routineMark()}<!-- (In the marks' colour, NOTE_MARK's; both light up with their word on hover) -->
  <Sprout class="size-3.5 {NOTE_MARK} group-hover/add:text-foreground" aria-hidden="true" />
{/snippet}
