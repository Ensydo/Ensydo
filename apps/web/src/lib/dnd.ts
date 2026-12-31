import {
  Accessibility,
  Cursor,
  KeyboardSensor,
  PointerActivationConstraints,
  PointerSensor,
  PreventSelection,
} from '@dnd-kit/dom';
import type { DragDropManager, Draggable } from '@dnd-kit/dom';
import { configurator, Plugin } from '@dnd-kit/abstract';
import type { DragDropProvider } from '@dnd-kit/svelte';
import type { ComponentProps } from 'svelte';

/** How long a finger (or pen) is held still before it drags, and how far it may stray, in px */
const TOUCH_HOLD_MS = 250;
const TOUCH_SLACK = 5;

/**
 * A press that was a tap by its own times. A busy phone hears of the lift late, after the hold's
 * timer: a quick tap had begun a drag by then, and opened nothing (IkdPATd9).
 */
export function wasTap(down: Event | null, up: PointerEvent): boolean {
  return (
    down instanceof PointerEvent &&
    up.pointerType !== 'mouse' &&
    up.timeStamp - down.timeStamp < TOUCH_HOLD_MS &&
    Math.hypot(up.clientX - down.clientX, up.clientY - down.clientY) <= TOUCH_SLACK
  );
}

/** How long after the lift its click may still come, in ms (as mobile-nav/tap-click.ts) */
const CLICK_MS = 1500;

/**
 * The click of a tap that had begun a drag goes to what was pressed (`down`'s target). The browser
 * gives it to what's under the finger as it lifts, and the drag may have moved the page by then
 * (its empty groups shown): on Upcoming it folded the day away, or opened the task above. A click
 * the app swallowed (the tap closed a new task's card, WindowShortcuts) stays swallowed.
 */
export function clickWhatWasPressed(down: PointerEvent) {
  const pressed = down.target;
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  addEventListener(
    'click',
    (e) => {
      controller.abort();
      if (e.defaultPrevented || e.target === pressed) return;
      if (!(pressed instanceof Element) || !pressed.isConnected) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      pressed.dispatchEvent(
        new PointerEvent('click', {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
          detail: e.detail,
          clientX: e.clientX,
          clientY: e.clientY,
          pointerId: down.pointerId,
          pointerType: down.pointerType,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          shiftKey: e.shiftKey,
          altKey: e.altKey,
        }),
      );
    },
    options,
  );
  // No click came (Android's WebView sends none at times): the next press is another tap, and a
  // click without one (a key's) its own.
  addEventListener('pointerdown', () => controller.abort(), options);
  setTimeout(() => controller.abort(), CLICK_MS);
}

/**
 * dnd-kit's pointer sensor, but a right-button press during a drag cancels it like Escape
 * (yGThorZq), and the context menu that press brings (on mouse down or, on Windows, on mouse
 * up) doesn't open. With the left button held, Chrome reports the right one as a chorded
 * `pointermove` with `button` 2, not a `pointerdown`; `contextmenu` is the fallback.
 *
 * And a drag that a tap began (`wasTap`) is dropped as the finger lifts, and its click goes to what
 * was pressed.
 */
class PointerSensorRightCancels extends PointerSensor {
  // The inherited `configure` would hand dnd-kit the plain PointerSensor.
  static override configure = configurator(PointerSensorRightCancels);
  #unbind: (() => void) | undefined;

  protected override handleStart(source: Draggable, event: PointerEvent) {
    super.handleStart(source, event);
    if (this.manager.dragOperation.status.idle || !this.controller) return;
    const right = (e: Event) => {
      if (e instanceof PointerEvent && e.button !== 2) return;
      e.preventDefault();
      e.stopPropagation();
      this.handleCancel(e);
      swallowContextMenu();
    };
    // (On the window: before dnd-kit's own, on the document, which ends the drag as a drop.)
    const up = (e: Event) => {
      if (!(e instanceof PointerEvent) || e.pointerId !== event.pointerId) return;
      if (!wasTap(event, e)) return;
      this.manager.actions.stop({ event: e, canceled: true });
      this.cleanup();
      clickWhatWasPressed(event);
    };
    this.#unbind = this.listeners.bind(window, [
      { type: 'pointerup', listener: up, options: { capture: true } },
      { type: 'pointermove', listener: right, options: { capture: true } },
      { type: 'pointerdown', listener: right, options: { capture: true } },
      { type: 'contextmenu', listener: right, options: { capture: true } },
    ]);
  }

  protected override cleanup() {
    this.#unbind?.();
    this.#unbind = undefined;
    super.cleanup();
  }
}

/** Keeps the context menu of a right-click that cancelled a drag shut, until shortly after release. */
function swallowContextMenu() {
  const controller = new AbortController();
  const { signal } = controller;
  const swallow = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    controller.abort();
  };
  const released = (e: PointerEvent) => {
    if (!(e.buttons & 2)) setTimeout(() => controller.abort(), 300);
  };
  window.addEventListener('contextmenu', swallow, { capture: true, signal });
  window.addEventListener('pointerup', released, { capture: true, signal });
  window.addEventListener('pointermove', released, { capture: true, signal });
  setTimeout(() => controller.abort(), 5000);
}

/**
 * Sensors for things dragged by the whole element, its button included (dnd-kit leaves buttons
 * alone by default): `button` is the selector of that button. Other controls inside still click.
 *
 * With a mouse a drag starts only once it moved 5 px, never by holding still (dnd-kit's default
 * also starts one after 200 ms): a touchpad tap holds the button about that long, while the
 * driver waits for a second tap, and the drag then swallowed the click. On touch a drag starts
 * (and pen) after a 250 ms hold, as dnd-kit does, so swipes and scrolling still work.
 */
export function wholeElementSensors(button: string) {
  return [
    PointerSensorRightCancels.configure({
      activationConstraints: (event) =>
        event.pointerType === 'mouse'
          ? [new PointerActivationConstraints.Distance({ value: 5 })]
          : [
              new PointerActivationConstraints.Delay({
                value: TOUCH_HOLD_MS,
                tolerance: TOUCH_SLACK,
              }),
            ],
      preventActivation: (event, source) => {
        const target = event.target;
        if (!(target instanceof Element) || target.closest(button)) return false;
        const control = target.closest(
          'input, select, textarea, button, a[href], [contenteditable=true]',
        );
        return !!control && control !== source.element;
      },
    }),
  ];
}

/**
 * What dnd-kit's Accessibility plugin would put on a grip dragged by keyboard too: a tab stop, a
 * button role and "draggable". Returns an attachment that adds them, then `attach`.
 */
export function draggableAttrs(
  attach: (node: HTMLElement) => void | (() => void),
): (node: HTMLElement) => void | (() => void) {
  return (node) => {
    if (!node.hasAttribute('tabindex') && !/^(button|a|input|select|textarea)$/i.test(node.tagName))
      node.tabIndex = 0;
    if (!node.hasAttribute('role') && node.tagName !== 'BUTTON')
      node.setAttribute('role', 'button');
    if (!node.hasAttribute('aria-roledescription'))
      node.setAttribute('aria-roledescription', 'draggable');
    return attach(node);
  };
}

/**
 * The grabbing cursor and no text selection while dragging, without dnd-kit's `* { cursor }` and
 * `* { user-select }` sheets: adding them at the start of a drag and removing them after it
 * restyled every element of the page, twice (zQK6zDIE). dnd-kit captures the pointer on `<body>`,
 * and Chrome then shows the body's cursor wherever the pointer is; `body > *` has its own
 * (layout.css), so the page doesn't inherit it.
 */
class CalmDrag extends Plugin<DragDropManager> {
  constructor(manager: DragDropManager) {
    super(manager);
    this.registerEffect(() => {
      if (!manager.dragOperation.status.initialized) return;
      const { style } = document.body;
      const controller = new AbortController();
      const options = { capture: true, signal: controller.signal };
      const deselect = () => document.getSelection()?.removeAllRanges();
      deselect();
      style.cursor = 'grabbing';
      document.addEventListener('selectstart', (e) => e.preventDefault(), options);
      document.addEventListener('selectionchange', deselect, options);
      return () => {
        controller.abort();
        style.cursor = '';
      };
    });
  }
}

/** Only Chromium is known to take the cursor from the element that captured the pointer. */
const chromium = () => typeof navigator !== 'undefined' && 'userAgentData' in navigator;

/** dnd-kit's plugins, with nothing that restyles the whole page (CalmDrag). */
const calmPlugins: PluginsFn = (defaults) =>
  chromium()
    ? [...defaults.filter((p) => p !== Cursor && p !== PreventSelection), CalmDrag]
    : defaults;

/**
 * The drag areas of lists, boards, checklists, routines and the sidebar: those without Accessibility. It
 * made every row a button around its own buttons, explained in English only, and went over every
 * registered row each time one more came, which took over a minute to open a list of 10 000 tasks
 * (docs/performance.md). The keyboard moves things there with Alt and an arrow key (lib/keys-only).
 */
export const lightPlugins: PluginsFn = (defaults) =>
  calmPlugins(defaults).filter((p) => p !== Accessibility);
type PluginsFn = Extract<
  NonNullable<ComponentProps<typeof DragDropProvider>['plugins']>,
  (defaults: never) => unknown
>;

/**
 * Sensors for things dragged only by a grip (`attachHandle`; phones' Arrange sheet): a drag
 * starts as soon as the finger or mouse moves, no hold, since the grip does nothing else. The
 * grip needs `touch-action: none` (no scrolling from it).
 */
export const gripSensors = [
  PointerSensorRightCancels.configure({
    activationConstraints: [new PointerActivationConstraints.Distance({ value: 3 })],
    preventActivation: () => false,
  }),
  KeyboardSensor,
];

/**
 * A checklist line's sensors: with a mouse it's dragged by its grip (`[data-grip]`, shown on
 * hover), so the text can still be selected; on touch by holding the line anywhere but its
 * checkbox, its × or its field while typing, like a task row (the line has no handle there).
 */
/**
 * Touch: how long a checklist line is held still before it drags. A sheet or card around it moves
 * on a swipe that starts sooner (`data-hold-drag`), and leaves one held this long to the line.
 */
export const CHECKLIST_HOLD_MS = TOUCH_HOLD_MS;
export const checklistSensors = [
  PointerSensorRightCancels.configure({
    activationConstraints: (event) =>
      event.pointerType === 'mouse'
        ? [new PointerActivationConstraints.Distance({ value: 5 })]
        : [
            new PointerActivationConstraints.Delay({
              value: CHECKLIST_HOLD_MS,
              tolerance: TOUCH_SLACK,
            }),
          ],
    preventActivation: (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return true;
      if (target.closest('[data-grip]')) return false;
      if (event.pointerType === 'mouse') return true;
      return !!target.closest('button, input:focus, a[href]');
    },
  }),
];
