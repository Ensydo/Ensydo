// @vitest-environment happy-dom
import { Accessibility, DragDropManager, Draggable, defaultPreset } from '@dnd-kit/dom';
import { afterEach, describe, expect, it } from 'vitest';
import { lightPlugins } from './dnd';

// patches/@dnd-kit__dom: a view left takes everything dnd-kit added to the page with it.

const nextFrames = () => new Promise((r) => setTimeout(r, 60));
const added = () => document.querySelectorAll('[id^="dnd-kit-"]').length;

/** A list with one row, as DragDropProvider makes it: every plugin first, ours an effect later */
async function list(ownPluginsAfter: () => Promise<unknown>) {
  const element = document.body.appendChild(document.createElement('div'));
  const manager = new DragDropManager();
  const row = new Draggable({ id: 'row', element }, manager);
  await ownPluginsAfter();
  manager.plugins = lightPlugins(defaultPreset.plugins as never) as never;
  await nextFrames();
  return { element, manager, row };
}

describe('what dnd-kit adds to the page', () => {
  afterEach(() => document.body.replaceChildren());

  it('nothing for a list without its Accessibility plugin', async () => {
    const { element, manager } = await list(() => Promise.resolve());
    expect(manager.registry.plugins.get(Accessibility)).toBeUndefined();
    expect(added()).toBe(0);
    expect(element.getAttributeNames()).toEqual([]);
    manager.destroy();
  });

  it('goes with the plugin once it has added it', async () => {
    const element = document.body.appendChild(document.createElement('div'));
    const manager = new DragDropManager();
    new Draggable({ id: 'row', element }, manager);
    await nextFrames();
    expect(added()).toBe(2);
    manager.destroy();
    await nextFrames();
    expect(added()).toBe(0);
  });
});
