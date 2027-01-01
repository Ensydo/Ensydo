<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * The calendar's own buttons. `title`: a phone's month, which opens its menu; `title-days`: the
   * same with one or several days in it, one size whatever they are, so that the longest ("28. Dez. – 3.
   * Jan.") has room beside the header's buttons (on the narrowest phones on two lines); `plan`: the
   * toolbar's main button, tinted while `on`; `habit`: a row in a day's habits; `task`: a row in a
   * phone's Plan sheet; `deadline` in a day's all-day row and `deadline-touch` in a phone's list,
   * red while `due`
   */
  type Look = 'title' | 'title-days' | 'plan' | 'habit' | 'task' | 'deadline' | 'deadline-touch';
  let {
    look,
    on = false,
    due = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & {
    look: Look;
    on?: boolean;
    due?: boolean;
    children?: Snippet;
  } = $props();

  const DEADLINE = 'hover:bg-accent flex min-w-0 items-center gap-1.5 rounded-item text-left';
  const LOOKS: Record<Look, string> = {
    title:
      'flex min-w-0 items-center gap-1 text-2xl font-title title-xl max-[380px]:text-xl max-[380px]:title-lg',
    'title-days':
      'flex min-w-0 items-center gap-0.5 text-left text-lg font-title title-lg max-[380px]:text-base max-[350px]:text-sm max-[350px]:leading-4 max-xs:text-base',
    plan: 'flex h-8 items-center gap-1.5 rounded-control px-3 text-sm font-medium transition-colors',
    habit:
      'hover:bg-accent flex min-h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm',
    task: 'active:bg-accent flex min-h-12 items-center gap-3 rounded-control px-2 text-left',
    // (A size larger in Day view's all-day row, which has the width: `group/allday`, dnzGW57w)
    deadline: `${DEADLINE} px-1.5 text-xs leading-5 group-data-roomy/allday:text-sm group-data-roomy/allday:leading-6`,
    'deadline-touch': `${DEADLINE} min-h-11 px-3 text-row`,
  };
</script>

<button
  type="button"
  class={cn(
    LOOKS[look],
    look === 'plan' &&
      (on
        ? 'bg-selection text-foreground ring-state/40 ring-1 ring-inset'
        : // (A primary button in all but name: its label weight too)
          'bg-primary text-primary-foreground hover:bg-primary-hover font-(weight:--primary-label-weight) shadow-sm'),
    look.startsWith('deadline') && (due ? 'text-destructive' : 'text-muted-foreground'),
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
