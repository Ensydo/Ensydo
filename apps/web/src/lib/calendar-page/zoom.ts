import { flushSync } from 'svelte';
import type { Attachment } from 'svelte/attachments';
import type { CalendarPage } from './view.svelte';

/**
 * The time grid's hours zoom (vIohy5ee): two fingers pinch them closer or further apart around
 * the point between them, a trackpad's pinch (Ctrl + scroll) around the pointer; down to all 24
 * hours on screen (`cal.minHour`), up to `ZOOM_MAX`. The hour under the fingers stays under them.
 * On the hours' scroller.
 */
export function pinchZoom(cal: CalendarPage): Attachment<HTMLElement> {
  return (el) => {
    let pinch: { d0: number; h0: number; y: number; hour: number } | null = null;

    const focus = (clientY: number) => {
      const y = clientY - el.getBoundingClientRect().top;
      return { y, hour: (y + el.scrollTop) / cal.HOUR };
    };
    /** Zooms to `px` an hour, `hour` staying at `y` in the scroller */
    const zoom = (px: number, y: number, hour: number) => {
      cal.zoomTo(px);
      flushSync();
      el.scrollTop = Math.max(0, hour * cal.HOUR - y);
    };
    const gap = (t: TouchList) =>
      Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);

    function start(e: TouchEvent) {
      if (e.touches.length !== 2) return;
      const f = focus((e.touches[0]!.clientY + e.touches[1]!.clientY) / 2);
      pinch = { d0: gap(e.touches), h0: cal.HOUR, ...f };
    }
    function move(e: TouchEvent) {
      if (!pinch || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      zoom((pinch.h0 * gap(e.touches)) / pinch.d0, pinch.y, pinch.hour);
    }
    function end(e: TouchEvent) {
      if (e.touches.length < 2) pinch = null;
    }
    function wheel(e: WheelEvent) {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const f = focus(e.clientY);
      zoom(cal.HOUR * Math.exp(-e.deltaY * 0.01), f.y, f.hour);
    }
    // Not as attributes: Svelte makes touch and wheel listeners passive, and a pinch mustn't
    // scroll or zoom the page
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
      el.removeEventListener('wheel', wheel);
    };
  };
}
