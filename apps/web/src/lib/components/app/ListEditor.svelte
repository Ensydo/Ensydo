<script lang="ts">
  import { AREA_ICON, BOARD_ICON, NOTEBOOK_ICON } from '#lib/list-icons.js';
  import { freshColor } from '#lib/colors.js';
  import { m } from '#lib/i18n.js';
  import { tick } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import * as Select from '#lib/components/ui/select/index.js';
  import type { ListTemplate } from '@ensydo/core';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { segmentGlide } from '#lib/segment-glide.js';
  import ListIcon from './ListIcon.svelte';
  import { keyboardOnFocus, releaseKeyboard } from '#lib/keyboard.svelte.js';
  import type { ListChanges } from '#lib/lists.js';
  import type { List } from '#lib/tasks.js';
  import type { ListKind } from '#lib/workspace/list-actions.svelte.js';
  import { cn } from '#lib/utils.js';
  import BottomSheet from './BottomSheet.svelte';
  import SheetMenu from './SheetMenu.svelte';
  import ColorSwatches from './ColorSwatches.svelte';
  import IconChooser from './IconChooser.svelte';
  import AreaIcon from './AreaIcon.svelte';
  import IconNameField from './IconNameField.svelte';

  /**
   * Edits a list's name, colour and icon, or makes a new list: the name first, with its icon on a
   * button beside it, which holds the icon and its colour (a popover on desktop, a page of the
   * sheet on phones). Editing a list also switches its colour on its tasks in mixed views (Today and
   * the like) on or off; a new list leaves that out (dgYDt0Q5). The Inbox keeps its name and icon.
   */
  let {
    list,
    creating = false,
    area = false,
    phone = false,
    templates = [],
    areas = [],
    startArea = '',
    usedColors = [],
    onsave,
    onclose,
  }: {
    /** The list to edit; null (and not creating) closes it */
    list: List | null;
    /** Makes a new list instead */
    creating?: boolean;
    /** An area (docs/decisions): no template, its tasks are its lists' */
    area?: boolean;
    /** A sheet above the keyboard instead of a dialog */
    phone?: boolean;
    /** Templates a new list can be made from */
    templates?: ListTemplate[];
    /** The areas a new list can go in (one or none: no Area row) */
    areas?: readonly List[];
    /** The area a new list starts in (another: the first) */
    startArea?: string;
    /** The colours lists, areas and habits have now: a new one starts with another (7JWccrgq) */
    usedColors?: readonly (string | null)[];
    /** The list's ID, or null for a new list (made from the template with that ID, if one was
     * picked, shown as `kind`, in the area `into`: an area's ID, or null for none) */
    onsave: (
      id: string | null,
      changes: ListChanges,
      template?: string | null,
      kind?: ListKind,
      into?: string | null,
    ) => void;
    onclose: () => void;
  } = $props();

  let name = $state('');
  let color = $state<string | null>(null);
  let icon = $state<string | null>(null);
  /** Its tasks show its colour in mixed views (with `tint`) */
  let marked = $state(false);
  /** The tint it had: kept unless the colour changes (older lists may have their own) */
  let tint = $state<string | null>(null);
  /** Phones: the sheet shows the icon and colour instead */
  let picking = $state(false);
  let nameInput = $state<HTMLInputElement | null>(null);
  /** A new list: the template it's made from, or '' for an empty one */
  let template = $state('');
  /** A new list: shown as a list, a board or a notebook (zmhqYSSn: one New list, the kind picked
   * in it) */
  let kind = $state<ListKind>('list');
  /** A new list: the area it goes in, or '' for none */
  let into = $state('');
  /** A new list's starting colour and icon (what a template's own replace) */
  let start = { color: null as string | null, icon: null as string | null };
  let editingId = '';
  const open = $derived(!!list || creating);

  $effect(() => {
    if (list && list.id !== editingId) {
      editingId = list.id;
      name = list.name;
      color = list.color;
      icon = list.icon;
      tint = list.tint;
      marked = !!list.tint;
      picking = false;
    } else if (creating && editingId !== 'new') {
      editingId = 'new';
      name = '';
      tint = null;
      // A colour of the palette nothing has yet, and the icon New showed (7JWccrgq, AdH2mvz4)
      color = freshColor(usedColors);
      icon = area ? AREA_ICON : null;
      start = { color, icon };
      marked = false;
      picking = false;
      template = '';
      kind = 'list';
      // (The first area: where a list without one shows)
      into = areas.find((a) => a.id === startArea)?.id ?? areas[0]?.id ?? '';
      // Straight to typing the name (on phones the keyboard was primed by the tap). In the
      // Android app once the sheet is in (onopened): the keyboard comes with the focus there, and
      // its resize mid-slide froze the slide (like search's, vPu5ecjo).
      if (!focusLater) void tick().then(() => nameInput?.focus());
    } else if (!list && !creating) editingId = '';
  });

  /** The Android app's phone sheet: the name field takes the focus once the sheet is in */
  const focusLater = $derived(phone && keyboardOnFocus);
  const inbox = $derived(list?.inbox ?? false);
  const preview = $derived({ icon, color, inbox });
  /** Marking needs a colour */
  const canMark = $derived(!!color || !!tint);

  function save(e?: SubmitEvent) {
    e?.preventDefault();
    const trimmed = name.trim();
    const newTint = !marked ? null : color && (color !== list?.color || !tint) ? color : tint;
    if (creating) {
      onsave(
        null,
        { name: trimmed, color, tint: newTint, icon },
        template || null,
        area ? 'list' : kind,
        area || areas.length < 2 ? undefined : into || null,
      );
    } else if (list) {
      onsave(list.id, {
        ...(inbox || !trimmed ? {} : { name: trimmed }),
        color,
        tint: newTint,
        // The Inbox always has the Inbox icon.
        icon: inbox ? null : icon,
      });
    }
    onclose();
  }

  const picked = $derived(templates.find((t) => t.id === template));
  /** The Area and Template picks: quiet filled pills, like the task details' chips */
  const pick = $derived(
    cn(
      'bg-fill-quiet hover:bg-accent dark:bg-fill-quiet dark:hover:bg-accent min-w-0 gap-2 rounded-pill border-0 ps-1.5 pe-2',
      phone ? 'h-10! text-base' : 'h-8',
    ),
  );
  const areaName = (id: string) =>
    id ? areas.find((a) => a.id === id)?.name || m.untitled() : m.area_default();

  /** Each kind's own icon, the one a new list starts with (1Gbh2nbZ's Board and Notebook) */
  const KIND_ICON = { list: null, board: BOARD_ICON, notebook: NOTEBOOK_ICON } as const;
  const KINDS = [
    { kind: 'list', label: () => m.layout_list(), explain: () => m.list_kind_list_explain() },
    { kind: 'board', label: () => m.layout_board(), explain: () => m.list_kind_board_explain() },
    {
      kind: 'notebook',
      label: () => m.layout_notebook(),
      explain: () => m.list_kind_notebook_explain(),
    },
  ] as const;
  /** The icon a new list starts with: its template's, else its kind's */
  const startIcon = (k: ListKind, t: ListTemplate | undefined) =>
    t?.icon ?? KIND_ICON[k] ?? start.icon;
  /** Picking a kind takes its icon, unless another was chosen already (as a template does) */
  function pickKind(k: ListKind) {
    if (icon === startIcon(kind, picked)) icon = startIcon(k, picked);
    kind = k;
  }

  /** Picking a template takes its icon and colour, unless others were chosen already. */
  const NONE = 'none';
  function pickTemplate(value: string) {
    const id = value === NONE ? '' : value;
    const before = templates.find((t) => t.id === template);
    template = id;
    const t = templates.find((x) => x.id === id);
    if (icon === startIcon(kind, before)) icon = startIcon(kind, t);
    if (color === (before?.content.color ?? start.color)) color = t?.content.color ?? start.color;
  }

  const title = $derived(
    area
      ? creating
        ? m.new_area()
        : m.area_edit()
      : creating
        ? m.new_list()
        : inbox
          ? m.list_inbox()
          : m.list_edit(),
  );
</script>

<!-- The icon and its colour (the popover on desktop, the sheet's second page on phones) -->
{#snippet chooser()}
  <div class="flex min-h-0 min-w-0 flex-col gap-4">
    <ColorSwatches
      id="list-colour"
      label={m.colour()}
      spread
      value={color}
      onchange={(c) => (color = c)}
    />
    {#if !inbox}
      <IconChooser value={icon} {color} stacked {phone} onchange={(i) => (icon = i)} />
    {/if}
  </div>
{/snippet}

{#snippet fields()}
  <!-- The icon's tile, then the name in a filled field like the search popup's (BFysQHqP: beside
       it, not inside) -->
  <IconNameField
    icon={preview}
    bind:name
    bind:input={nameInput}
    {area}
    {phone}
    pen={!creating}
    fixed={inbox ? m.list_inbox() : undefined}
    placeholder={picked?.name || m.untitled()}
    testid="list-icon-button"
    popoverTestid="list-icon-popover"
    {chooser}
    onpick={() => (picking = true)}
  />
  {#if creating && !area}
    <!-- List · Board · Notebook (zmhqYSSn, the user's A): the title stays New list -->
    <div
      class={cn('segmented grid grid-cols-3', phone && 'segmented-lg')}
      role="radiogroup"
      aria-label={m.layout_switch()}
      data-testid="list-kind"
      {@attach segmentGlide}
    >
      {#each KINDS as k (k.kind)}
        <button
          type="button"
          role="radio"
          aria-checked={kind === k.kind}
          class="segment gap-1.5"
          data-testid="list-kind-{k.kind}"
          onclick={() => pickKind(k.kind)}
        >
          <ListIcon
            list={{ icon: KIND_ICON[k.kind], color: null, inbox: false }}
            class="size-4 shrink-0"
          />
          {k.label()}
        </button>
      {/each}
    </div>
    <!-- What the layout is for (BFysQHqP); two lines' room, so switching doesn't move the dialog -->
    <p
      class="text-muted-foreground -mt-2 min-h-[2lh] px-1 text-xs leading-snug text-pretty"
      data-testid="list-kind-explain"
    >
      {KINDS.find((k) => k.kind === kind)?.explain()}
      {m.list_kind_later()}
    </p>
  {/if}
  {#if creating && !area && (areas.length > 1 || templates.length)}
    <!-- Each label right before its pick (BFysQHqP: far apart, they didn't read as a pair); an
         area shows as it does everywhere: its icon in its colour -->
    <div class="grid grid-cols-[max-content_minmax(0,max-content)] items-center gap-x-3 gap-y-2">
      {#if areas.length > 1}
        {@const a = areas.find((x) => x.id === into)}
        <span class="text-muted-foreground text-sm" id="list-area-label">{m.list_area()}</span>
        <Select.Root type="single" bind:value={into}>
          <Select.Trigger class={pick} aria-labelledby="list-area-label" data-testid="list-area">
            {#if a}<AreaIcon area={a} />{/if}
            <span class="truncate">{areaName(into)}</span>
          </Select.Trigger>
          <Select.Content>
            {#each areas as x (x.id)}
              <Select.Item value={x.id} label={x.name || m.untitled()}>
                <AreaIcon area={x} />
                {x.name || m.untitled()}
              </Select.Item>
            {/each}
          </Select.Content>
        </Select.Root>
      {/if}
      {#if templates.length}
        <span class="text-muted-foreground text-sm" id="list-template-label">{m.template()}</span>
        <Select.Root type="single" value={template || NONE} onValueChange={pickTemplate}>
          <Select.Trigger
            class={cn(pick, !picked && 'ps-2.5')}
            aria-labelledby="list-template-label"
            data-testid="list-template"
          >
            {#if picked}<ListIcon
                list={{ icon: picked.icon, color: null, inbox: false }}
                class="size-4"
              />{/if}
            <span class="truncate">{picked ? picked.name || m.untitled() : m.template_none()}</span>
          </Select.Trigger>
          <Select.Content>
            <Select.Item value={NONE} label={m.template_none()} />
            {#each templates as t (t.id)}
              <Select.Item value={t.id} label={t.name || m.untitled()}>
                <ListIcon list={{ icon: t.icon, color: null, inbox: false }} class="size-4" />
                {t.name || m.untitled()}
              </Select.Item>
            {/each}
          </Select.Content>
        </Select.Root>
      {/if}
    </div>
  {/if}
  {#if !creating && !area}
    <label class="flex min-h-11 items-center justify-between gap-4">
      <span class="text-sm">{m.list_mark_tasks()}</span>
      <Switch bind:checked={marked} disabled={!canMark} data-testid="list-mark-tasks" />
    </label>
  {/if}
{/snippet}

{#if phone}
  <BottomSheet
    bind:open={() => open, (o) => !o && onclose()}
    label={title}
    class="px-4 pt-1 pb-[env(safe-area-inset-bottom)]"
    testid="list-editor"
    onopened={() => focusLater && creating && nameInput?.focus({ preventScroll: true })}
    onclosed={() => void tick().then(releaseKeyboard)}
  >
    <form class="flex flex-col gap-4" onsubmit={save}>
      <span class="text-muted-foreground text-sm font-semibold">{title}</span>
      {@render fields()}
      <!-- Always in sight, above the keyboard -->
      <Button size="lg" type="submit" class="mb-3 w-full rounded-xl text-base">
        {creating ? (area ? m.area_create() : m.list_create()) : m.action_save()}
      </Button>
    </form>
  </BottomSheet>
  <!-- Over the editor, which stays (a sheet from a sheet never closes it, Xt2CW60h) -->
  <SheetMenu bind:open={picking} title={m.icon_and_colour()} testid="list-icon-sheet" sheet>
    <div class="px-3 pb-2">{@render chooser()}</div>
  </SheetMenu>
{:else}
  <Dialog.Root {open} onOpenChange={(o) => !o && onclose()}>
    <Dialog.Content
      class="gap-4 sm:max-w-sm"
      data-testid="list-editor"
      onOpenAutoFocus={(e) => {
        // The name, not the icon button: it's what's typed first.
        if (!nameInput) return;
        e.preventDefault();
        nameInput.focus();
      }}
    >
      <form class="flex min-w-0 flex-col gap-4" onsubmit={save}>
        <Dialog.Header>
          <Dialog.Title class="text-lg font-semibold title-lg">{title}</Dialog.Title>
          <Dialog.Description class="sr-only">{m.list_edit_desc()}</Dialog.Description>
        </Dialog.Header>
        {@render fields()}
        <!-- No rule and no tint above the buttons -->
        <Dialog.Footer>
          <Button variant="outline" onclick={onclose}>{m.action_cancel()}</Button>
          <Button type="submit"
            >{creating ? (area ? m.area_create() : m.list_create()) : m.action_save()}</Button
          >
        </Dialog.Footer>
      </form>
    </Dialog.Content>
  </Dialog.Root>
{/if}
