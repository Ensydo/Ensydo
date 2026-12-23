import {
  Accessibility,
  KeyboardSensor,
  PointerActivationConstraints,
  PointerSensor,
} from '@dnd-kit/dom';
import type { Draggable } from '@dnd-kit/dom';
import { configurator } from '@dnd-kit/abstract';
import type { DragDropProvider } from '@dnd-kit/svelte';
import type { ComponentProps } from 'svelte';
import { unlessLate } from './hold-timer';

/**
 * dnd-kit's pointer sensor, but a right-button press during a drag cancels it like Escape
 * (yGThorZq), and the context menu that press brings (on mouse down or, on Windows, on mouse
 * up) doesn't open. With the left button held, Chrome reports the right one as a chorded
 * `pointermove` with `button` 2, not a `pointerdown`; `contextmenu` is the fallback.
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
    this.#unbind = this.listeners.bind(window, [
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

/** dnd-kit's hold before a drag, which a lift heard of late still makes a tap (`unlessLate`). */
class HoldDelay extends PointerActivationConstraints.Delay {
  #due = 0;
  #cancel: (() => void) | undefined;

  override onEvent(event: PointerEvent) {
    if (event.type === 'pointerdown') this.#due = performance.now() + this.options.value;
    super.onEvent(event);
  }

  override activate(event: PointerEvent) {
    this.#cancel = unlessLate(this.#due, () => super.activate(event));
  }

  override abort() {
    this.#cancel?.();
    super.abort();
  }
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
          : [new HoldDelay({ value: 250, tolerance: 5 })],
      preventActivation: (event, source) => {
        const target = event.target;
        if (!(target instanceof Element) || target.closest(button)) return false;
        const control = target.closest(
          'input, select, textarea, button, a[href], [contenteditable=true]',
        );
        return !!control && control !== source.element;
      },
    }),
    KeyboardSensor,
  ];
}

/**
 * What dnd-kit's Accessibility plugin would put on an element dragged by keyboard too: a tab
 * stop, a button role and "draggable". The list's and board's drag area go without that plugin:
 * it went over every registered row each time one more came, which took over a minute to open a
 * list of 10 000 tasks (docs/performance.md). Returns an attachment that adds them, then `attach`.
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

/** The drag area of a list or a board: dnd-kit's plugins without Accessibility (see above). */
export const lightPlugins: PluginsFn = (defaults) => defaults.filter((p) => p !== Accessibility);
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
export const CHECKLIST_HOLD_MS = 250;
export const checklistSensors = [
  PointerSensorRightCancels.configure({
    activationConstraints: (event) =>
      event.pointerType === 'mouse'
        ? [new PointerActivationConstraints.Distance({ value: 5 })]
        : [new HoldDelay({ value: CHECKLIST_HOLD_MS, tolerance: 5 })],
    preventActivation: (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return true;
      if (target.closest('[data-grip]')) return false;
      if (event.pointerType === 'mouse') return true;
      return !!target.closest('button, input:focus, a[href]');
    },
  }),
  KeyboardSensor,
];
