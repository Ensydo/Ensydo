import { devicePx } from './scroll-motion.svelte.js';

/**
 * A row that scrolls sideways with the wheel (a board, the sections' strip), unless `skip` says
 * the event is for something inside. A mouse wheel's steps are eased (by time, so a 144 Hz
 * screen glides as long as a 60 Hz one; by frames it went twice as fast there, HnBxEVnm); a
 * trackpad's stream of small steps moves it directly, as the browser would, or it would lag
 * behind the fingers.
 */
export function sideWheel(el: HTMLElement, skip?: (e: WheelEvent) => boolean) {
  /** Where it's going, and where it is (in fractions; scrollLeft takes device pixels) */
  let target = 0;
  let at = 0;
  let frame = 0;
  let last = 0;
  /** When a trackpad's step came last: steps after it are the trackpad's too */
  let pad = -Infinity;
  const step = (now: number) => {
    // Scrolled meanwhile by something else (dragging its empty space, a glide): from there.
    if (Math.abs(el.scrollLeft - devicePx(at)) > 2) return stop();
    const dt = Math.max(0, Math.min(64, now - last));
    last = now;
    at += (target - at) * (1 - Math.exp(-dt / WHEEL_EASE_MS));
    if (Math.abs(target - at) < 0.5) at = target;
    el.scrollLeft = devicePx(at);
    // (Stuck at an edge, as the board got narrower: scrolled by something else, next frame.)
    frame = at === target ? 0 : requestAnimationFrame(step);
  };
  /** Moves it `delta` pixels further; false when there's nowhere to go. */
  const by = (delta: number, e?: WheelEvent) => {
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 0) return false;
    if (e && trackpadStep(e, delta)) pad = e.timeStamp;
    if (!frame) target = at = el.scrollLeft;
    target = Math.min(max, Math.max(0, target + delta));
    if (e && e.timeStamp - pad < 300) {
      stop();
      el.scrollLeft = target;
      return true;
    }
    if (!frame) {
      // (A frame's worth already: it moves on the first one.)
      last = performance.now() - 16;
      frame = requestAnimationFrame(step);
    }
    return true;
  };
  const onWheel = (e: WheelEvent) => {
    if (e.shiftKey || e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    if (skip?.(e)) return;
    if (by(wheelPx(e, e.deltaY), e)) e.preventDefault();
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };
  el.addEventListener('wheel', onWheel, { passive: false });
  return {
    by,
    stop,
    destroy() {
      el.removeEventListener('wheel', onWheel);
      cancelAnimationFrame(frame);
    },
  };
}

/**
 * How long a wheel step's glide takes to cover two thirds of its way (ms); about 3× that to
 * arrive. 47 ms at 60 Hz before (0.3 a frame), half that at 120 Hz.
 */
const WHEEL_EASE_MS = 70;

/**
 * Whether a wheel event is a trackpad's: a mouse wheel's steps are big (Chrome: 100 px a notch;
 * Firefox counts lines), a trackpad's small, often sideways too; Chrome's old `wheelDeltaY` is
 * -3 × its delta then.
 */
function trackpadStep(e: WheelEvent, delta: number) {
  if (e.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return false;
  if (e.deltaX !== 0 || Math.abs(delta) < 40) return true;
  const legacy = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
  return legacy !== undefined && legacy !== 0 && legacy === -3 * e.deltaY;
}

/** A wheel event's `delta` in pixels */
export const wheelPx = (e: WheelEvent, delta: number) =>
  e.deltaMode === WheelEvent.DOM_DELTA_LINE ? delta * 16 : delta;
