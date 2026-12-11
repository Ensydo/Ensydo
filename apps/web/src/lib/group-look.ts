import type { Component } from 'svelte';
import ClockAlert from '@lucide/svelte/icons/clock-alert';
import Flag from '@lucide/svelte/icons/flag';
import Pin from '@lucide/svelte/icons/pin';
import TagIcon from '@lucide/svelte/icons/tag';
import { app } from './app.svelte';
import { OVERDUE, PINNED } from './arrange';
import { colorText } from './colors';
import { dayHint } from './dates';
import { priority } from './priority';

/** What a group's heading shows beside its name, by the group's key (`arrange`'s keys). */
export interface GroupLook {
  /** Faint words after the name: a day's date and how far off it is */
  hint?: string;
  /** The name's colour (a priority's, a tag's) */
  tone?: string;
  icon?: Component;
  iconClass?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A day's group: its date and "in 3 days" (not for today), faint after its name (MsSeo3AT). A
 * group's tag or priority: its icon in its colour, and the name in it too (CYMMefpB).
 */
export function groupLook(key: string, label: string, today: string): GroupLook {
  // Pinned: a pin and its own colour, apart from the sections below it (kVLYF98x). Violet, as
  // amber, red and blue already speak for priorities and dates.
  /* eslint-disable ensydo-style/tokens -- the Pinned colour (data) */
  if (key === PINNED)
    return {
      tone: 'text-violet-600 dark:text-violet-400',
      icon: Pin,
      iconClass: 'text-violet-500 fill-violet-500/25',
    };
  /* eslint-enable ensydo-style/tokens */
  // Overdue: a late clock in the heading's red (NhSWC1R0; not Reschedule's calendar beside it),
  // as Habits has its target and Schedule its calendar (the tools' icons).
  if (key === OVERDUE) return { icon: ClockAlert, iconClass: 'text-destructive' };
  if (DAY.test(key)) return { hint: dayHint(key, today) };
  const p = /^p([0-3])$/.exec(key);
  if (p) {
    const prio = priority(Number(p[1]));
    return {
      tone: prio.value ? prio.text : undefined,
      icon: Flag,
      iconClass: prio.value ? `${prio.text} fill-current` : 'text-muted-foreground',
    };
  }
  if (key.startsWith('#')) {
    const tone = colorText(app.tagColor(label)) || undefined;
    return { tone, icon: TagIcon, iconClass: tone ?? 'opacity-70' };
  }
  if (key === 'no-tag') return { icon: TagIcon, iconClass: 'text-muted-foreground' };
  return {};
}
