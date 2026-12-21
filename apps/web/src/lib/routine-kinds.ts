import type { RoutineKind } from '@ensydo/kernel';
import type { Component } from 'svelte';
import Ban from '@lucide/svelte/icons/ban';
import BrushCleaning from '@lucide/svelte/icons/brush-cleaning';
import Sprout from '@lucide/svelte/icons/sprout';
import { m } from '#lib/i18n.js';

/**
 * The three kinds of routine (GJmdMsRM): Do (build), Avoid
 * (break) and Chore (keep up), each with its icon and colour from the palette. The editor's
 * switch and the cards use these, so a kind looks the same everywhere.
 */
export const ROUTINE_KIND_LOOK: Record<
  RoutineKind,
  { label: () => string; Icon: Component<{ class?: string }>; color: string }
> = {
  build: { label: () => m.routine_kind_build(), Icon: Sprout, color: 'green' },
  avoid: { label: () => m.routine_kind_avoid(), Icon: Ban, color: 'orange' },
  chore: { label: () => m.routine_kind_chore(), Icon: BrushCleaning, color: 'blue' },
};
