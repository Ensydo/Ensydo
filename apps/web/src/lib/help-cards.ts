import { m } from './i18n';
import { TIPS, type TipId } from './tips.svelte';

/**
 * The cards of Settings › Help › Tips (https://app.ensydo.com/t/xcpgh7AY):
 * one per fast way, each with a looping demo (HelpDemo.svelte) and a Try it that closes Settings
 * and points the tip bubble at the real button. They cover the same ground as the one-time tips
 * (lib/tips.svelte.ts); a card with `tip` counts that tip as learned once tried.
 */
export interface HelpCard {
  id: string;
  title: () => string;
  text: () => string;
  /** Where it applies: `bar` the phone's bottom bar, `touch` touch screens, `mouse` a mouse */
  where: 'bar' | 'touch' | 'mouse' | 'any';
  /** What Try it points at (the first one in sight) */
  anchor: string;
  tip?: TipId;
}

export const HELP_CARDS: HelpCard[] = [
  {
    id: 'add-drag',
    title: () => m.help_card_add_drag(),
    text: () => m.help_card_add_drag_text(),
    where: 'bar',
    anchor: TIPS['add-drag'].anchor,
    tip: 'add-drag',
  },
  {
    id: 'bar-slide',
    title: () => m.help_card_bar_slide(),
    text: () => m.help_card_bar_slide_text(),
    where: 'bar',
    anchor: TIPS['bar-slide'].anchor,
    tip: 'bar-slide',
  },
  {
    id: 'swipe',
    title: () => m.help_card_swipe(),
    text: () => `${TIPS.swipe.text()} ${m.help_card_swipe_more()}`,
    where: 'touch',
    anchor: TIPS.swipe.anchor,
    tip: 'swipe',
  },
  {
    id: 'long-press',
    title: () => m.help_card_long_press(),
    text: () => m.help_card_long_press_text(),
    where: 'touch',
    anchor: 'main [data-testid=task]',
  },
  {
    id: 'quick-add',
    title: () => m.help_card_quick_add(),
    text: () => m.help_card_quick_add_text(),
    where: 'any',
    anchor: TIPS['quick-add'].anchor,
    tip: 'quick-add',
  },
  {
    id: 'keys',
    title: () => m.help_card_keys(),
    text: () => m.tip_add_key(),
    where: 'mouse',
    anchor: TIPS['add-key'].anchor,
    tip: 'add-key',
  },
  {
    id: 'pick-several',
    title: () => m.help_card_pick_several(),
    text: () => m.tip_pick_several(),
    where: 'mouse',
    anchor: TIPS['pick-several'].anchor,
    tip: 'pick-several',
  },
  {
    id: 'nest',
    title: () => m.help_card_nest(),
    text: () => m.help_card_nest_text(),
    where: 'mouse',
    anchor: '[data-sidebar=sidebar] [data-testid=list]',
  },
];

/** The cards for this screen: the phone's first, the mouse's only where there is one */
export function helpCards(env: { bar: boolean; touch: boolean }): HelpCard[] {
  return HELP_CARDS.filter((c) =>
    c.where === 'bar'
      ? env.bar
      : c.where === 'touch'
        ? env.touch
        : c.where === 'mouse'
          ? !env.touch
          : true,
  );
}
