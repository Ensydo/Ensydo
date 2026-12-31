// @vitest-environment happy-dom
import { DragDropManager, Draggable, defaultPreset } from '@dnd-kit/dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lightPlugins } from './dnd';

const nextFrames = () => new Promise((r) => setTimeout(r, 60));
/** Sheets with a rule for every element: adding or removing one restyles the whole page. */
const forEverything = () =>
  [...document.querySelectorAll('style')].filter((s) => /^\s*\*\s*\{/.test(s.textContent)).length;

async function dragging() {
  const element = document.body.appendChild(document.createElement('div'));
  const manager = new DragDropManager({ plugins: lightPlugins(defaultPreset.plugins as never) });
  const source = new Draggable({ id: 'row', element }, manager);
  await nextFrames();
  manager.actions.start({ source, coordinates: { x: 0, y: 0 } });
  await nextFrames();
  expect(manager.dragOperation.status.dragging).toBe(true);
  return manager;
}

describe('a drag leaves the rest of the page alone (zQK6zDIE)', () => {
  beforeEach(() => {
    document.getAnimations = () => []; // happy-dom has none
    Object.defineProperty(navigator, 'userAgentData', { value: {}, configurable: true });
  });
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'userAgentData');
    document.body.replaceChildren();
  });

  it('the cursor is on the body only, and goes with the drag', async () => {
    const manager = await dragging();
    expect(forEverything()).toBe(0);
    expect(document.body.style.cursor).toBe('grabbing');
    const select = new Event('selectstart', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(select);
    expect(select.defaultPrevented).toBe(true);

    manager.actions.stop({ canceled: true });
    await nextFrames();
    expect(document.body.style.cursor).toBe('');
    const after = new Event('selectstart', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
    manager.destroy();
  });

  it("browsers that may show another cursor keep dnd-kit's rules", async () => {
    Reflect.deleteProperty(navigator, 'userAgentData');
    const manager = await dragging();
    expect(forEverything()).toBe(2);
    manager.destroy();
  });
});
