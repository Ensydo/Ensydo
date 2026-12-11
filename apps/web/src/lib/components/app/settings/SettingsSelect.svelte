<script lang="ts">
  import { Select as SelectPrimitive } from 'bits-ui';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import * as Select from '#lib/components/ui/select/index.js';
  import { cn } from '#lib/utils.js';

  /**
   * A select in a SettingsRow: the value as quiet text with a ›, like iOS; a tap opens the
   * options. The whole row opens it: the trigger's ::after covers
   * its SettingsRow.
   */
  let {
    id,
    value,
    options,
    onchange,
    shown,
    testid,
    labelledby,
  }: {
    id?: string;
    value: string;
    /**
     * `group`: a hairline where it changes; `depth`: a step in; `heading`: a name that isn't a
     * choice (the bar's place picker); `testid`: the option's own
     */
    options: {
      value: string;
      label: string;
      group?: string;
      depth?: number;
      heading?: boolean;
      testid?: string;
    }[];
    onchange: (value: string) => void;
    /** What the trigger says, when the value isn't one of the options */
    shown?: string;
    testid?: string;
    labelledby?: string;
  } = $props();
  const label = $derived(options.find((o) => o.value === value)?.label ?? shown ?? value);
</script>

<Select.Root type="single" {value} onValueChange={onchange}>
  <SelectPrimitive.Trigger
    {id}
    data-testid={testid}
    aria-labelledby={labelledby}
    data-row-target
    class="text-muted-foreground hover:text-foreground after:absolute after:inset-0 after:content-[''] focus-ring data-[state=open]:text-foreground -me-1.5 ms-auto flex min-h-9 max-w-full shrink-0 items-center gap-1 rounded-md ps-2 pe-1 text-sm select-none disabled:pointer-events-none disabled:opacity-50"
  >
    <!-- (Under its label and still too long, big fonts: on more lines, sxMMh4jY) -->
    <span class="min-w-0 py-1.5 text-end break-words">{label}</span>
    <ChevronRight class="size-4 shrink-0" />
  </SelectPrimitive.Trigger>
  <Select.Content align="end">
    {#each options as o, n (o.value)}
      {#if n && o.group !== options[n - 1]?.group}<Select.Separator />{/if}
      {#if o.heading}
        <Select.Label>{o.label}</Select.Label>
      {:else}
        <Select.Item
          value={o.value}
          label={o.label}
          class={cn((o.depth ?? 0) > 0 && 'pl-6')}
          data-testid={o.testid}
        />
      {/if}
    {/each}
  </Select.Content>
</Select.Root>
