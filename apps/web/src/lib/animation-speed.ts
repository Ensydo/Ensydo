import { scrollDriven } from './composite';

/**
 * Debug: every animation in the app runs slower (Settings → Appearance → Animation speed), to see
 * what happens frame by frame. It sets the playback rate of the browser's animations: CSS
 * transitions and animations (as they start), and Web Animations, which Svelte's transitions are.
 * Timers in our code that wait for an animation use `slowed()`.
 */
let rate = 1;

/** The debug playback rate (1: normal) */
export const animationRate = () => rate;

/** `ms` stretched by the debug animation speed (a timer that waits for an animation) */
export const slowed = (ms: number) => ms / rate;

function apply(animations: Animation[]) {
  // (Not one on a scroll timeline: slowed, it'd stop short of the scroll's end, `scrollDriven`.)
  for (const a of animations)
    if (a.playbackRate !== rate && !scrollDriven(a)) a.playbackRate = rate;
}

let installed = false;
function install() {
  installed = true;
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (this: Element, ...args: Parameters<typeof animate>) {
    const a = animate.apply(this, args);
    if (rate !== 1) a.playbackRate = rate;
    return a;
  };
  const started = (e: Event) => {
    if (rate !== 1 && e.target instanceof Element) apply(e.target.getAnimations());
  };
  document.addEventListener('transitionrun', started, true);
  document.addEventListener('animationstart', started, true);
}

/** 1: normal; 0.25: four times slower */
export function setAnimationSpeed(next: number) {
  if (!(next > 0)) next = 1;
  if (next !== 1 && !installed) install();
  rate = next;
  apply(document.getAnimations());
}
