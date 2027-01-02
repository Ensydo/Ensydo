<script lang="ts">
  import { onMount } from 'svelte';
  import { Slider as Range } from 'bits-ui';
  import { Button } from '#lib/components/ui/button/index.js';
  import {
    CalendarButton,
    CalendarDayCell,
    CalendarLayerButton,
  } from '#lib/components/ui/calendar-button/index.js';
  import { AddButton, AddLine } from '#lib/components/ui/add-button/index.js';
  import { SplitButton } from '#lib/components/ui/split-button/index.js';
  import {
    ChecklistButton,
    ChecklistField,
    ChecklistText,
  } from '#lib/components/ui/checklist/index.js';
  import { ColorSwatch, ColorThumb } from '#lib/components/ui/color-swatch/index.js';
  import * as Command from '#lib/components/ui/command/index.js';
  import { ScrimButton } from '#lib/components/ui/scrim/index.js';
  import { SearchButton } from '#lib/components/ui/search-button/index.js';
  import { UndoButton } from '#lib/components/ui/undo-button/index.js';
  import { FileButton, FilePage } from '#lib/components/ui/file-button/index.js';
  import { InlineField } from '#lib/components/ui/inline-field/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { TextButton } from '#lib/components/ui/text-button/index.js';
  import { Textarea } from '#lib/components/ui/textarea/index.js';
  import * as InputGroup from '#lib/components/ui/input-group/index.js';
  import * as Select from '#lib/components/ui/select/index.js';
  import * as Tabs from '#lib/components/ui/tabs/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { colorBg } from '#lib/colors.js';
  import * as Avatar from '#lib/components/ui/avatar/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { CardRow } from '#lib/components/ui/card-row/index.js';
  import { Chip, ChipClear, ChipRemove } from '#lib/components/ui/chip/index.js';
  import {
    HeadingButton,
    PageTitleButton,
    SectionToggle,
  } from '#lib/components/ui/heading-button/index.js';
  import { IconTile } from '#lib/components/ui/icon-tile/index.js';
  import { BubbleButton } from '#lib/components/ui/bubble-button/index.js';
  import {
    RoutineCircle,
    RoutineCircleName,
    RoutineCircleNew,
  } from '#lib/components/ui/routine-circle/index.js';
  import { RowButton } from '#lib/components/ui/row-button/index.js';
  import { RowIconButton } from '#lib/components/ui/row-icon-button/index.js';
  import { SwipeButton } from '#lib/components/ui/swipe-button/index.js';
  import { PanelButton } from '#lib/components/ui/panel-button/index.js';
  import { MediaButton } from '#lib/components/ui/media-button/index.js';
  import { TouchRow } from '#lib/components/ui/touch-row/index.js';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import { Slider } from '#lib/components/ui/slider/index.js';
  import { Progress } from '#lib/components/ui/progress/index.js';
  import { Steps } from '#lib/components/ui/steps/index.js';
  import { Skeleton } from '#lib/components/ui/skeleton/index.js';
  import { Separator } from '#lib/components/ui/separator/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Kbd } from '#lib/components/ui/kbd/index.js';
  import { MenuRow } from '#lib/components/ui/menu-row/index.js';
  import { ChoiceCard } from '#lib/components/ui/choice-card/index.js';
  import { Segment } from '#lib/components/ui/segment/index.js';
  import { ToolFolded, ToolSegment, toolTrack } from '#lib/components/ui/tool-segment/index.js';
  // The files themselves, not the sidebar's index: that would split the whole sidebar off the app's start
  import SidebarFoldButton from '#lib/components/ui/sidebar/sidebar-fold-button.svelte';
  import SidebarGroupButton from '#lib/components/ui/sidebar/sidebar-group-button.svelte';
  import { SettingsButton } from '#lib/components/ui/settings-button/index.js';
  import SidebarAccountButton from '#lib/components/ui/sidebar/sidebar-account-button.svelte';
  import SidebarIconButton from '#lib/components/ui/sidebar/sidebar-icon-button.svelte';
  import SidebarMenuHint from '#lib/components/ui/sidebar/sidebar-menu-hint.svelte';
  import { WhenButton, WhenField } from '#lib/components/ui/when/index.js';
  import * as SearchWell from '#lib/components/ui/search-well/index.js';
  // (The file viewer's own buttons, two of MediaButton's looks)
  import '#lib/viewer.css';
  import { touchOnly } from '#lib/pointer.js';
  import {
    Check,
    ChevronDown,
    ChevronRight,
    Inbox,
    Plus,
    Search,
    Settings,
    Trash2,
    X,
  } from '@lucide/svelte';

  /**
   * Every ui component (src/lib/components/ui) and its variants, light and dark side by side, with
   * a mouse or on touch (CRP634ZP, docs/components.md). Look here before building a control: a
   * missing look becomes a variant or a new ui component, then shows up here.
   */

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    // The page light, so the left half is light whatever the theme (the right half is a .dark box)
    const html = document.documentElement;
    const dark = html.classList.contains('dark');
    html.classList.remove('dark');
    const pointer = html.dataset.pointer;
    return () => {
      html.classList.toggle('dark', dark);
      setPointer(pointer === 'touch' ? 'touch' : 'mouse');
    };
  });

  /** Shows the control sizes of either pointer (kit.css "Control sizes" follow <html data-pointer>) */
  function setPointer(mode: 'mouse' | 'touch') {
    document.documentElement.dataset.pointer = mode;
    dispatchEvent(new Event('ensydo:pointer'));
  }

  const variants = [
    'default',
    'secondary',
    'outline',
    'outline-clear',
    'outline-accent',
    'ghost',
    'ghost-accent',
    'quiet',
    'muted',
    'pager',
    'tinted',
    'destructive',
    'destructive-ghost',
    'destructive-outline',
    'destructive-tint',
    'destructive-solid',
    'link',
  ] as const;
  const whenLooks = [
    'tile',
    'day',
    'chip',
    'row',
    'clear',
    'reading',
    'length',
    'pill',
    'time',
    'time-tile',
    'today',
    'choice',
    'other',
    'add',
    'remove',
    'segment',
    'weekday',
    'step',
    'line',
    'back',
    'wipe',
    'cancel',
  ] as const;
  const sizes = ['xs', 'sm', 'default', 'lg'] as const;
  const moreSizes = [
    'touch',
    'sheet',
    'sheet-lg',
    'choice',
    'choice-lg',
    'chip',
    'notice',
    'notice-quiet',
    'confirm',
    'confirm-lg',
    'flush',
    'flush-round',
    'back',
    'words',
    'words-xs',
  ] as const;
  const iconSizes = [
    'icon-xs',
    'icon-sm',
    'icon',
    'icon-lg',
    'icon-lg-round',
    'icon-round',
    'icon-bar',
    'icon-bar-lg',
  ] as const;
  let segment = $state('week');
  let on = $state(true);
  let ticked = $state(true);
  let level = $state([40]);
  let fruit = $state('apple');
</script>

<svelte:head><title>Components · Ensydo</title></svelte:head>

{#snippet heading(text: string, note?: string)}
  <h2 class="section-label mt-8 mb-1">{text}</h2>
  {#if note}<p class="text-muted-foreground mb-3 text-meta">{note}</p>{/if}
{/snippet}

{#snippet catalog()}
  {@render heading('Button', 'variant × size; sizes follow the pointer (dense with a mouse).')}
  <div class="flex flex-col gap-3">
    {#each variants as variant (variant)}
      <div class="flex flex-wrap items-center gap-2">
        {#each sizes as size (size)}
          <Button {variant} {size}>{variant} {size}</Button>
        {/each}
      </div>
    {/each}
    <div class="flex flex-wrap items-center gap-2">
      {#each moreSizes as size (size)}
        <Button variant="outline" {size}>{size}</Button>
      {/each}
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <Button><Plus />With icon</Button>
      <Button variant="outline" disabled>Disabled</Button>
    </div>
    <p class="text-muted-foreground text-xs">
      A sentence with <Button variant="link" size="inline">a link inside</Button> (size inline).
    </p>
  </div>

  {@render heading(
    'Icon buttons',
    'icon-xs · icon-sm · icon · icon-lg · icon-round · icon-bar (headers, toolbars) · icon-bar-lg',
  )}
  <div class="flex flex-wrap items-center gap-2">
    {#each iconSizes as size (size)}
      <Button variant="ghost" {size} aria-label={size}><Settings /></Button>
    {/each}
    {#each iconSizes as size (size)}
      <Button variant="outline" {size} aria-label={size}><Trash2 /></Button>
    {/each}
  </div>

  {@render heading(
    'Fields',
    'Input (h-control-lg for a form’s main field), InputGroup, Textarea, SearchWell, Select',
  )}
  <div class="flex max-w-sm flex-col gap-3">
    <Label for="cat-name-{touchOnly()}">Name</Label>
    <Input id="cat-name-{touchOnly()}" placeholder="Input" />
    <Input class="h-control-lg" placeholder="Input, a form's main field" />
    <Input placeholder="Invalid" aria-invalid="true" />
    <Input variant="filled" placeholder="variant filled (filled-lg in a sheet)" />
    <Input variant="title" placeholder="variant title: a name heading its editor (title-lg)" />
    <Input variant="key" placeholder="variant key: a recovery key" />
    <Input variant="key-typed" placeholder="variant key-typed: in its blocks" />
    <Input variant="code" placeholder="variant code: a backup code" />
    <Input variant="underlined" placeholder="variant underlined: a filter's name (-lg)" />
    <Input variant="heading" placeholder="variant heading: a section's name, renamed" />
    <InputGroup.Root>
      <InputGroup.Addon><Search /></InputGroup.Addon>
      <InputGroup.Input placeholder="InputGroup with an addon" />
      <InputGroup.Addon align="inline-end"><Kbd>⌘K</Kbd></InputGroup.Addon>
    </InputGroup.Root>
    <InputGroup.Root size="lg">
      <InputGroup.Input placeholder="lg, with its action" />
      <InputGroup.Addon align="inline-end">
        <InputGroup.Button size="action" variant="default">Add</InputGroup.Button>
      </InputGroup.Addon>
    </InputGroup.Root>
    <InputGroup.Root size="sheet">
      <InputGroup.Input placeholder="sheet, on a phone" />
      <InputGroup.Addon align="inline-end">
        <InputGroup.Button size="action-sheet" variant="default">Add</InputGroup.Button>
      </InputGroup.Addon>
    </InputGroup.Root>
    <Textarea placeholder="Textarea" />
    <Textarea tall placeholder="Textarea tall" />
    <Textarea code placeholder="Textarea code" />
    <Textarea bare placeholder="Textarea bare" />
    <SearchWell.Root>
      <SearchWell.Field
        ><Search /><span>SearchWell: the sidebar head's search</span></SearchWell.Field
      >
      <SearchWell.Action aria-label="Action"><Settings /></SearchWell.Action>
    </SearchWell.Root>
    <div class="flex items-center gap-2">
      <Select.Root type="single" bind:value={fruit}>
        <Select.Trigger>{fruit}</Select.Trigger>
        <Select.Content>
          {#each ['apple', 'pear', 'plum'] as f (f)}<Select.Item value={f}>{f}</Select.Item>{/each}
        </Select.Content>
      </Select.Root>
      <Select.Root type="single" bind:value={fruit}>
        <Select.Trigger size="sm">{fruit}</Select.Trigger>
        <Select.Content>
          {#each ['apple', 'pear', 'plum'] as f (f)}<Select.Item value={f}>{f}</Select.Item>{/each}
        </Select.Content>
      </Select.Root>
      <Select.Root type="single" bind:value={fruit}>
        <Select.Trigger variant="filled">{fruit}</Select.Trigger>
        <Select.Content>
          {#each ['apple', 'pear', 'plum'] as f (f)}<Select.Item value={f}>{f}</Select.Item>{/each}
        </Select.Content>
      </Select.Root>
      <Select.Root type="single" bind:value={fruit}>
        <Select.Trigger variant="panel">{fruit} (panel)</Select.Trigger>
        <Select.Content>
          {#each ['apple', 'pear', 'plum'] as f (f)}<Select.Item value={f}>{f}</Select.Item>{/each}
        </Select.Content>
      </Select.Root>
    </div>
  </div>

  {@render heading(
    'Choices',
    'Segment on a segmented track (kit.css), segmented-lg, Tabs, Switch, Checkbox, Slider',
  )}
  <div class="flex max-w-sm flex-col gap-4">
    {#each ['segmented', 'segmented segmented-lg'] as look (look)}
      <div class="{look} grid grid-cols-3" role="radiogroup" aria-label="Range">
        {#each ['day', 'week', 'month'] as s (s)}
          <Segment role="radio" aria-checked={segment === s} onclick={() => (segment = s)}
            >{s}</Segment
          >
        {/each}
      </div>
    {/each}
    {#each ['default', 'dense', 'kind', 'kind-touch'] as const as size (size)}
      <div class="{toolTrack} gap-0.5" role="radiogroup" aria-label="ToolSegment {size}">
        {#each ['day', 'week', 'month'] as s (s)}
          <ToolSegment {size} on={segment === s} onclick={() => (segment = s)}>{s}</ToolSegment>
        {/each}
      </div>
    {/each}
    <ToolFolded class="h-10" aria-label="ToolFolded"><Search /></ToolFolded>
    {#each ['mode', 'plan', 'person'] as const as look (look)}
      <div class="grid grid-cols-2 gap-2" role="radiogroup" aria-label="ChoiceCard {look}">
        {#each ['day', 'week'] as s (s)}
          <ChoiceCard
            {look}
            on={segment === s}
            role="radio"
            aria-checked={segment === s}
            onclick={() => (segment = s)}>{look} {s}</ChoiceCard
          >
        {/each}
      </div>
    {/each}
    <ChoiceCard look="who">ChoiceCard who</ChoiceCard>
    <Tabs.Root value="tasks">
      <Tabs.List>
        <Tabs.Trigger value="tasks">Tasks</Tabs.Trigger>
        <Tabs.Trigger value="habits">Habits</Tabs.Trigger>
        <Tabs.Trigger value="calendar">Calendar</Tabs.Trigger>
      </Tabs.List>
    </Tabs.Root>
    <div class="flex items-center gap-6">
      <Switch bind:checked={on} aria-label="Switch" />
      <Checkbox bind:checked={ticked} aria-label="Checkbox" />
      <Slider type="multiple" bind:value={level} max={100} class="flex-1" />
    </div>
  </div>

  {@render heading(
    'Menus and rows',
    'DropdownMenu, Popover; MenuRow for a sheet’s or popover’s rows',
  )}
  <div class="flex max-w-sm flex-col gap-3">
    <div class="flex gap-2">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}<Button variant="outline" {...props}>DropdownMenu</Button
            >{/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content>
          <DropdownMenu.Item current><Inbox />current</DropdownMenu.Item>
          <DropdownMenu.Item tone="accent"><Inbox />accent</DropdownMenu.Item>
          <DropdownMenu.Item tone="muted"><Inbox />muted</DropdownMenu.Item>
          <DropdownMenu.Item><Settings />Settings</DropdownMenu.Item>
          <DropdownMenu.Separator />
          <DropdownMenu.Item variant="destructive"><Trash2 />Delete</DropdownMenu.Item>
          <DropdownMenu.Separator />
          <DropdownMenu.Press onSelect={() => {}}>
            {#snippet child({ props })}<Button variant="outline" size="xs" {...props}>Press</Button
              >{/snippet}
          </DropdownMenu.Press>
          <DropdownMenu.RadioGroup class="segmented" value="a" aria-label="RadioPress">
            {#each ['a', 'b'] as value (value)}
              <DropdownMenu.RadioPress {value}>
                {#snippet child({ props })}<Segment {...props}>{value}</Segment>{/snippet}
              </DropdownMenu.RadioPress>
            {/each}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      <DropdownMenu.Late>
        {#snippet button({ props })}<Button variant="outline" {...props}>DropdownMenu.Late</Button
          >{/snippet}
        <DropdownMenu.Item><Inbox />Move to Inbox</DropdownMenu.Item>
        <DropdownMenu.Item><Settings />Settings</DropdownMenu.Item>
      </DropdownMenu.Late>
      <Popover.Root>
        <Popover.Trigger>
          {#snippet child({ props })}<Button variant="outline" {...props}>Popover</Button>{/snippet}
        </Popover.Trigger>
        <Popover.Content class="w-64">A small panel by its trigger.</Popover.Content>
      </Popover.Root>
      <Popover.Root>
        <Popover.Trigger variant="icon" aria-label="variant icon"
          ><Settings class="size-4" /></Popover.Trigger
        >
        <Popover.Content class="w-64"
          >Opened by an icon (icon-sm in a narrow panel).</Popover.Content
        >
      </Popover.Root>
      {#each ['icon-sm', 'icon-sm-on', 'heading', 'ring'] as const as variant (variant)}
        <Popover.Root>
          <Popover.Trigger {variant} aria-label="variant {variant}"
            ><Settings class="size-4" /></Popover.Trigger
          >
          <Popover.Content clear class="w-64">
            <p class="bg-card rounded-xl p-3">{variant}; clear: this card draws itself.</p>
          </Popover.Content>
        </Popover.Root>
      {/each}
    </div>
    <div class="bg-popover rounded-surface p-1">
      {#each ['Inbox', 'Today', 'Upcoming'] as row (row)}
        <MenuRow chosen={row === 'Today'}>
          <Inbox class="size-4" />{row}<ChevronRight class="text-muted-foreground ms-auto size-4" />
        </MenuRow>
      {/each}
      <MenuRow action><Plus />Add one (action)</MenuRow>
      <MenuRow disabled>Disabled</MenuRow>
      <MenuRow large>In a phone’s sheet (large)</MenuRow>
    </div>
    <div class="bg-card ring-outline rounded-surface flex flex-col overflow-hidden ring-1">
      {#each ['default', 'lg', 'xl'] as const as size (size)}
        <CardRow {size} class="row-rule">
          <span class="flex-1 text-sm">CardRow {size}</span><ChevronRight
            class="text-muted-foreground size-4"
          />
        </CardRow>
      {/each}
    </div>
    <label class="border-input flex h-9 items-center gap-2 rounded-md border px-2.5">
      <Inbox class="size-4" />
      {#each ['default', 'sm', 'lg', 'row'] as const as size (size)}
        <InlineField {size} placeholder="InlineField {size}" aria-label="InlineField {size}" />
      {/each}
    </label>
    <p class="text-muted-foreground flex gap-3 text-xs">
      <TextButton>TextButton</TextButton>
      <span class="bg-accent inline-flex items-center gap-0.5 rounded-pill ps-2 pe-0.5 text-micro"
        >ChipRemove<ChipRemove aria-label="ChipRemove"><X class="size-3" /></ChipRemove></span
      >
      <TextButton variant="link">link</TextButton>
      <TextButton variant="link-quiet">link-quiet</TextButton>
      <TextButton variant="more">more</TextButton>
      <TextButton variant="action">action</TextButton>
      <TextButton variant="action-accent">action-accent</TextButton>
      <TextButton variant="strong">strong</TextButton>
      <TextButton variant="side">side</TextButton>
      <TextButton variant="side-accent">side-accent</TextButton>
      <TextButton variant="fold">fold<ChevronDown class="size-3.5" /></TextButton>
      <TextButton variant="load">load</TextButton>
      <TextButton variant="older"><ChevronDown class="size-4" />older</TextButton>
      <TextButton variant="learn">learn ↗</TextButton>
      <TextButton variant="opens">opens<ChevronRight class="size-4" /></TextButton>
      <TextButton variant="done">done</TextButton>
      <TextButton variant="opens-meta">opens-meta<ChevronRight class="size-4" /></TextButton>
    </p>
    {#each [false, true] as touch (touch)}
      <div class="flex flex-wrap items-center gap-1.5">
        {#each ['plain', 'fill', 'ring', 'set', 'token', 'tag', 'person', 'person-off'] as const as look (look)}
          <Chip {look} {touch}><Inbox />Chip {look}</Chip>
          <Chip {look} {touch} on>on</Chip>
        {/each}
      </div>
    {/each}
    <HeadingButton><Inbox class="size-4" />HeadingButton</HeadingButton>
    <HeadingButton quiet>HeadingButton quiet</HeadingButton>
    <HeadingButton section
      ><Inbox class="text-muted-foreground size-section-icon" />HeadingButton section<ChevronRight
        class="text-muted-foreground size-section-icon"
      /></HeadingButton
    >
    <div class="bg-popover rounded-surface p-1">
      {#each ['row', 'lines', 'menu', 'pick', 'back', 'up'] as const as size (size)}
        <TouchRow {size}><Inbox class="size-4" />TouchRow {size}</TouchRow>
      {/each}
      <TouchRow open>TouchRow open</TouchRow>
      <TouchRow chosen>TouchRow chosen</TouchRow>
      <TouchRow chosen={false}>TouchRow, not chosen</TouchRow>
      <TouchRow size="menu" destructive><Trash2 />TouchRow destructive</TouchRow>
    </div>
    <div class="rounded-surface flex flex-wrap items-center gap-2 bg-zinc-950 p-2 text-white">
      {#each ['icon', 'viewer', 'tool', 'tool-lg', 'swatch', 'current'] as const as look (look)}
        <MediaButton {look} aria-label="MediaButton {look}"><Inbox class="size-4" /></MediaButton>
      {/each}
      {#each ['action', 'choice', 'tab', 'solid', 'quiet', 'danger', 'outline'] as const as look (look)}
        <MediaButton {look}>{look}</MediaButton>
      {/each}
      {#each ['tool', 'choice', 'tab', 'swatch'] as const as look (look)}
        <MediaButton {look} on>on</MediaButton>
      {/each}
    </div>
    <div class="flex items-end gap-3">
      {#each ['picture', 'drawing'] as const as look (look)}
        <div class="group/att relative size-20">
          <FileButton {look} aria-label="FileButton {look}"><Inbox class="size-5" /></FileButton>
          <FileButton look="remove" class="top-1 right-1" aria-label="FileButton remove"
            ><Plus class="size-3.5 rotate-45" /></FileButton
          >
        </div>
      {/each}
      {#each [false, true] as small (small)}
        <FileButton look="page" class="w-20" aria-label="FileButton page">
          <span class="block aspect-[3/4] overflow-hidden rounded-md border shadow-xs">
            <FilePage {small} sheet={small} label="PDF" tint="bg-destructive" />
          </span>
          <span class="block truncate text-xs">FileButton page</span>
        </FileButton>
      {/each}
      <FileButton look="page" class="w-20" aria-label="FileButton page, lines, loading">
        <span class="block aspect-[3/4] overflow-hidden rounded-md border shadow-xs">
          <FilePage lines={['FilePage', 'lines']} loading label="TXT" tint="bg-muted-foreground" />
        </span>
      </FileButton>
      <FileButton look="play" aria-label="FileButton play"><ChevronRight /></FileButton>
      <FileButton look="play-sm" aria-label="FileButton play-sm"><ChevronRight /></FileButton>
    </div>
    <div class="group/att flex text-sm">
      <FileButton look="name">FileButton name</FileButton>
      <FileButton look="shot">FileButton shot</FileButton>
      <Button variant="ghost" size="icon-xs" reveal="file" aria-label="Button reveal file"
        ><Plus /></Button
      >
    </div>
    <CalendarButton look="title">CalendarButton title</CalendarButton>
    <CalendarButton look="title-days">CalendarButton title-days</CalendarButton>
    <div class="flex gap-2">
      <CalendarButton look="plan">CalendarButton plan</CalendarButton>
      <CalendarButton look="plan" on>on</CalendarButton>
    </div>
    <CalendarButton look="habit"><Inbox class="size-4" />CalendarButton habit</CalendarButton>
    <CalendarButton look="task">CalendarButton task</CalendarButton>
    {#each ['deadline', 'deadline-touch'] as const as look (look)}
      <CalendarButton {look}>CalendarButton {look}</CalendarButton>
      <CalendarButton {look} due>due</CalendarButton>
    {/each}
    {#each ['menu', 'sidebar', 'phone'] as const as place (place)}
      <div class="group/head flex h-9 items-center gap-1 text-xs font-medium">
        <CalendarLayerButton look="fold"
          >CalendarLayerButton fold, action, eye: {place}</CalendarLayerButton
        >
        <CalendarLayerButton look="action" {place} aria-label="CalendarLayerButton action {place}"
          ><Plus class="size-3.5" /></CalendarLayerButton
        >
        <CalendarLayerButton look="eye" {place} rest aria-label="CalendarLayerButton eye {place}"
          ><Settings class="size-3.5" /></CalendarLayerButton
        >
      </div>
    {/each}
    <PageTitleButton look="section">PageTitleButton section</PageTitleButton>
    <PageTitleButton look="icon" aria-label="PageTitleButton icon"
      ><Inbox class="size-6" /></PageTitleButton
    >
    <div class="text-muted-foreground flex gap-1">
      <Button variant="ghost" ink>Button ink</Button><Button variant="outline" ink>ink</Button
      ><Button variant="secondary" size="sm" plain>plain</Button><Button wrap variant="outline"
        >wrap: a long label</Button
      ><Button variant="ghost" size="emoji" aria-label="Button emoji">👋</Button><Button
        variant="outline"
        size="emoji-lg"
        aria-label="Button emoji-lg">👋</Button
      ><Button variant="ghost" size="tile" aria-label="Button tile"><X /></Button>
    </div>
    <div class="group/check flex w-full items-start">
      <Checkbox size="line" aria-label="Checkbox line" class="mt-2" />
      <ChecklistField line aria-label="ChecklistField" value="ChecklistField" class="ms-2" />
      <ChecklistButton look="remove" aria-label="ChecklistButton remove"
        ><Trash2 class="size-control-icon" /></ChecklistButton
      >
      <ChecklistButton look="grip" aria-label="ChecklistButton grip"
        ><Plus class="size-4" /></ChecklistButton
      >
    </div>
    <div class="flex w-full items-start gap-2">
      <ChecklistText>ChecklistText</ChecklistText><ChecklistText done>done</ChecklistText
      ><ChecklistText room>room</ChecklistText>
      <ChecklistField line covered aria-label="ChecklistField covered" value="covered" />
    </div>
    <ChecklistButton look="fold"
      ><ChevronRight class="size-3.5" />ChecklistButton fold</ChecklistButton
    >
    <AddLine>
      <AddButton look="line"
        ><Plus /><span class="truncate">AddLine, AddButton line</span></AddButton
      >
      <AddButton look="extra"><Inbox class="size-3.5" /><span>extra</span></AddButton>
    </AddLine>
    <div class="flex gap-4">
      <div class="flex">
        <SplitButton part="main"><Plus />SplitButton main</SplitButton>
        <SplitButton part="more" aria-label="SplitButton more"><ChevronDown /></SplitButton>
      </div>
      <SplitButton part="whole"><Plus />whole</SplitButton>
    </div>
    <RowButton look="reminder" class="w-full"><Inbox class="size-4" />RowButton reminder</RowButton>
    <RowButton look="list"><Inbox class="size-4" />RowButton list</RowButton>
    <RowButton look="filter"><Check class="size-3.5" />RowButton filter</RowButton>
    <RowButton look="place"><Inbox class="size-4.5" />RowButton place</RowButton>
    <RowButton look="start">RowButton start</RowButton>
    <RowButton look="start-head">RowButton start-head</RowButton>
    <RowButton look="person"><Inbox class="size-4" />RowButton person</RowButton>
    <RowButton look="name"><Inbox class="size-4" />RowButton name</RowButton>
    <RowButton look="show"><Inbox />RowButton show</RowButton>
    <RowButton look="show-touch"><Inbox />RowButton show-touch</RowButton>
    <div class="flex items-center gap-2">
      {#each [false, true] as touch (touch)}
        <RowIconButton look="menu" {touch} aria-label="RowIconButton menu {touch}"
          ><Settings /></RowIconButton
        >
        <RowIconButton look="menu" {touch} on aria-label="RowIconButton menu on {touch}"
          ><Settings /></RowIconButton
        >
        <RowIconButton look="menu" {touch} ink aria-label="RowIconButton menu ink {touch}"
          ><Settings /></RowIconButton
        >
        <span class="group/show flex"
          ><RowIconButton look="show" {touch} faint aria-label="RowIconButton show faint {touch}"
            ><Settings /></RowIconButton
          ></span
        >
        <RowIconButton look="show" {touch} aria-label="RowIconButton show {touch}"
          ><Settings /></RowIconButton
        >
        <RowIconButton look="show" {touch} on aria-label="RowIconButton show on {touch}"
          ><Settings /></RowIconButton
        >
        <RowIconButton look="close" {touch} aria-label="RowIconButton close {touch}"
          ><X class="size-4" /></RowIconButton
        >
      {/each}
    </div>
    <div class="flex h-14 gap-1">
      <SwipeButton><Check class="size-4" />SwipeButton</SwipeButton>
      <SwipeButton main><Check class="size-4" />main</SwipeButton>
    </div>
    {#each ['primary', 'ink'] as const as ground (ground)}
      <div
        class={['flex gap-1 rounded-lg p-2', ground === 'primary' ? 'bg-primary' : 'bg-foreground']}
      >
        <BubbleButton {ground}>BubbleButton {ground}</BubbleButton>
        <BubbleButton {ground} look="word">word</BubbleButton>
        <BubbleButton {ground} look="go">go</BubbleButton>
      </div>
    {/each}
    <div class="flex w-full flex-col">
      <SearchButton><Search class="size-5" />SearchButton row</SearchButton>
      <SearchButton on>on</SearchButton>
      <SearchButton lit>lit</SearchButton>
    </div>
    <SearchButton look="recent">SearchButton recent</SearchButton>
    <SearchButton look="filter">filter</SearchButton>
    <SearchButton look="icon" aria-label="SearchButton icon"><Search class="size-4" /></SearchButton
    >
    <SearchButton look="icon" on aria-label="SearchButton icon on"
      ><Search class="size-4" /></SearchButton
    >
    <Command.Button look="remove">Command.Button remove</Command.Button>
    <Command.Button look="field" aria-label="Command.Button field" aria-pressed
      ><Settings class="size-4" /></Command.Button
    >
    <Command.Button look="key" class="text-xs"><Kbd>?</Kbd>key</Command.Button>
    <UndoButton look="ring" class="size-10" aria-label="UndoButton ring"
      ><Settings class="size-4.5" /></UndoButton
    >
    <UndoButton look="act">UndoButton act</UndoButton>
    <UndoButton look="act-touch">act-touch</UndoButton>
    <UndoButton look="show" accent>show</UndoButton>
    <div class="flex items-center gap-3 [--card-h:60px] [--rim:8px]">
      <UndoButton look="card" aria-label="UndoButton card"><Settings class="size-5" /></UndoButton>
      <UndoButton look="card-act">card-act</UndoButton>
      <UndoButton look="card-show" accent>card-show</UndoButton>
    </div>
    <Separator orientation="vertical" size="island" class="self-center" />
    <ColorSwatch outline aria-label="ColorSwatch outline" />
    <ColorSwatch class="bg-primary" aria-label="ColorSwatch" />
    <Range.Root
      type="single"
      value={50}
      aria-label="ColorThumb"
      class="relative mt-12 flex h-7 w-40 touch-none items-center"
    >
      <span class="bg-muted h-6 w-full rounded-pill"></span>
      <ColorThumb color="bg-primary" />
    </Range.Root>
    <div class="relative h-12 w-40 overflow-hidden">
      <ScrimButton class="absolute" aria-label="ScrimButton" />
    </div>
    <div class="grid h-14 grid-cols-3 text-xs" style:--cal-line="var(--border)">
      <CalendarDayCell first>CalendarDayCell</CalendarDayCell>
      <CalendarDayCell outside>outside</CalendarDayCell>
      <CalendarDayCell target>target</CalendarDayCell>
    </div>
    {#each ['mouse', 'touch', 'dense'] as const as size (size)}
      <div class="bg-popover rounded-surface flex flex-wrap items-center gap-1.5 p-2">
        <span class="w-full text-xs">WhenButton {size}</span>
        {#each whenLooks as look (look)}
          <WhenButton {look} {size}>{look}</WhenButton>
        {/each}
        {#each ['tile', 'day', 'chip', 'row', 'length', 'pill', 'time', 'time-tile', 'choice', 'other', 'weekday'] as const as look (look)}
          <WhenButton {look} {size} on>on</WhenButton>
        {/each}
        <WhenButton look="segment" {size} role="radio" aria-checked="true">picked</WhenButton>
        <WhenButton look="chip" {size} on tone="red">red</WhenButton>
        <WhenButton look="chip" {size} on tone="late">late</WhenButton>
        <WhenButton look="choice" {size} on tone="red">red</WhenButton>
        <WhenButton look="add" {size} tone="red">red</WhenButton>
      </div>
    {/each}
    {#each ['time', 'length', 'pill'] as const as look (look)}
      <WhenField {look} placeholder="WhenField {look}" aria-label="WhenField {look}" />
    {/each}
    <WhenField look="length" dense placeholder="WhenField dense" aria-label="WhenField dense" />
    <div class="flex gap-3">
      <Label variant="plain">Label plain</Label><Label variant="quiet">Label quiet</Label><Label
        wrap>Label wrap</Label
      ><Label row>Label row</Label>
    </div>
    <div class="bg-sidebar rounded-surface flex items-center gap-2 p-2">
      {#each ['foot', 'head', 'head-touch', 'close', 'island'] as const as size (size)}
        <SidebarIconButton {size} aria-label="Sidebar.IconButton {size}"
          ><Settings class="size-4" /></SidebarIconButton
        >
      {/each}
      <SidebarIconButton press aria-label="Sidebar.IconButton press"
        ><Settings class="size-4" /></SidebarIconButton
      >
      <SidebarMenuHint>Sidebar.MenuHint</SidebarMenuHint>
    </div>
    <div class="bg-sidebar rounded-surface flex p-2">
      <SidebarAccountButton>Sidebar account button</SidebarAccountButton>
    </div>
    <div class="flex flex-col gap-1">
      {#each ['row', 'rail', 'card', 'rail-card'] as const as look (look)}
        <SettingsButton {look}><Settings class="size-4" />SettingsButton {look}</SettingsButton>
      {/each}
      {#each ['rail', 'rail-card'] as const as look (look)}
        <SettingsButton {look} current>SettingsButton {look}, current</SettingsButton>
      {/each}
    </div>
    <span class="relative inline-flex self-start">
      <Chip look="set" class="pe-6">Chip with ChipClear</Chip>
      <ChipClear aria-label="ChipClear"><Plus class="size-3 rotate-45" /></ChipClear>
    </span>
    <div class="bg-sidebar group/filters rounded-surface relative p-1">
      <SidebarGroupButton look="fold"
        ><ChevronRight class="size-3.5" />Sidebar.GroupButton fold, add</SidebarGroupButton
      >
      <SidebarGroupButton look="add" aria-label="Sidebar.GroupButton add"
        ><Plus class="size-4" /></SidebarGroupButton
      >
    </div>
    <div class="group/menu-item bg-sidebar rounded-surface relative h-8 px-2 py-1.5 text-xs">
      Sidebar.FoldButton
      <SidebarFoldButton touch class="right-1" aria-label="Sidebar.FoldButton touch"
        ><ChevronRight class="size-4" /></SidebarFoldButton
      >
      <SidebarFoldButton class="right-9" aria-label="Sidebar.FoldButton"
        ><ChevronRight class="size-4" /></SidebarFoldButton
      >
    </div>
    <div class="flex gap-0.5">
      {#each [0, 0.4, 1] as fraction (fraction)}
        <div class="text-primary flex w-24 flex-col items-center">
          <RoutineCircle {fraction} done={fraction === 1} aria-label="RoutineCircle {fraction}"
            ><Inbox class="size-5" /></RoutineCircle
          >
          <RoutineCircleName name="Routine Circle Name" open={fraction === 0.4} />
        </div>
      {/each}
      <div class="flex w-24"><RoutineCircleNew name="New" /></div>
    </div>
    <div class="flex items-center gap-3">
      <IconTile aria-label="IconTile"><Inbox class="size-5" /></IconTile>
      <IconTile large aria-label="IconTile large"><Inbox class="size-6" /></IconTile>
      <IconTile pen={false} aria-label="IconTile without its pen"><Inbox class="size-5" /></IconTile
      >
      <PanelButton look="side">PanelButton side</PanelButton>
    </div>
    <div class="bg-fill-quiet rounded-control grid grid-cols-2 gap-0.5 p-0.5">
      <PanelButton look="part" on aria-pressed="true">PanelButton part</PanelButton>
      <PanelButton look="part" aria-pressed="false">off</PanelButton>
    </div>
    <div class="group/section flex items-center gap-1">
      <SectionToggle>SectionToggle</SectionToggle>
      <Button variant="ghost" size="icon-xs" reveal="menu" aria-label="Button reveal menu"
        ><Settings /></Button
      >
      <Button variant="ghost" size="icon-xs" reveal="add" aria-label="Button reveal add"
        ><Plus /></Button
      >
    </div>
    <SectionToggle warn>SectionToggle warn</SectionToggle>
    <SectionToggle tone="text-primary-text">SectionToggle tone</SectionToggle>
    <SectionToggle ghost>SectionToggle ghost</SectionToggle>
  </div>

  {@render heading('The rest', 'Avatar, Kbd, Progress, Steps, Skeleton, Separator')}
  <div class="flex max-w-sm flex-col gap-3">
    <div class="flex items-center gap-3">
      {#each ['sm', 'default', 'lg'] as const as size (size)}
        <Avatar.Root {size}
          ><Avatar.Fallback class={colorBg('blue')}>CS</Avatar.Fallback></Avatar.Root
        >
      {/each}
      <Avatar.Root><Avatar.Fallback neutral><Avatar.Person /></Avatar.Fallback></Avatar.Root>
      <Kbd>⌘</Kbd><Kbd>K</Kbd>
      <Kbd variant="quiet">Q</Kbd><Kbd variant="segment">L</Kbd>
      <span class="bg-primary rounded-control p-1"><Kbd variant="on-primary">↵</Kbd></span>
    </div>
    <Progress value={60} />
    <Progress value={60} quiet />
    <Steps step={2} of={3} label="Steps: step 2 of 3" />
    <Skeleton class="h-4 w-40" />
    <Separator />
    <div class="flex items-center gap-2 text-xs">
      bar <Separator orientation="vertical" size="bar" /> bar-touch
      <Separator orientation="vertical" size="bar-touch" /> between a bar's groups
    </div>
  </div>
{/snippet}

<div class="bg-background text-foreground min-h-dvh">
  <header class="mx-auto max-w-6xl px-4 pt-6 sm:px-6">
    <h1 class="text-lg font-semibold">Components</h1>
    <p class="text-muted-foreground max-w-prose text-sm">
      Every ui component and variant (src/lib/components/ui, docs/components.md), light and dark.
      App screens compose these; a look that's missing becomes a variant here, not classes where
      it's used. Overlays (Dialog, Sheet, AlertDialog, Tooltip, Command) open over the page.
    </p>
    <div class="segmented mt-4 grid max-w-xs grid-cols-2" role="radiogroup" aria-label="Pointer">
      {#each [['mouse', 'Mouse'], ['touch', 'Touch']] as const as [mode, label] (mode)}
        <button
          type="button"
          role="radio"
          aria-checked={touchOnly() === (mode === 'touch')}
          class="segment"
          data-testid="pointer-{mode}"
          onclick={() => setPointer(mode)}>{label}</button
        >
      {/each}
    </div>
  </header>
  <div class="mx-auto grid max-w-6xl gap-4 px-4 pb-16 sm:px-6 lg:grid-cols-2">
    <section class="bg-background text-foreground min-w-0 py-2">
      {@render catalog()}
    </section>
    <section
      class="dark bg-background text-foreground rounded-surface min-w-0 px-4 py-2 sm:px-6"
      style="color-scheme: dark"
    >
      {@render catalog()}
    </section>
  </div>
</div>
