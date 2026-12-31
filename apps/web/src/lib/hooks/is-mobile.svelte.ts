import { MediaQuery } from 'svelte/reactivity';

const DEFAULT_MOBILE_BREAKPOINT = 768;

export class IsMobile extends MediaQuery {
  constructor(breakpoint: number = DEFAULT_MOBILE_BREAKPOINT) {
    // In rem, as Tailwind's breakpoints (lib/breakpoints.ts)
    super(`width < ${breakpoint / 16}rem`);
  }
}
