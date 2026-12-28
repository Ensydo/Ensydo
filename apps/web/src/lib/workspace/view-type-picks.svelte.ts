import { SvelteMap } from 'svelte/reactivity';
import { withPicks, type Preset } from './notebooks.js';

/**
 * View types (list, board, notebook) just picked here whose save hasn't been read back yet: they
 * show over the saved ones until then. A saved view type wins over this device's look, and two
 * picks are saved one after the other: B then L quickly, on a busy device, showed the list, then
 * the board again as B's save came in, then the list. A new task's card opened in that moment
 * sat in the board and went with it, and what was typed next went nowhere (xDzlhfj8).
 */
export class ViewTypePicks {
  readonly #picks = new SvelteMap<string, { type: Preset }>();

  /** The saved view types with the picks still being saved over them */
  over(saved: ReadonlyMap<string, Preset>): ReadonlyMap<string, Preset> {
    return withPicks(saved, this.#picks);
  }

  /**
   * `type` picked for the list `id`: shown until `save` ends (stored and read back, or failed:
   * what's saved shows again), unless another one was picked meanwhile, which then shows.
   */
  async pick(id: string, type: Preset, save: () => Promise<unknown>) {
    const pick = { type };
    this.#picks.set(id, pick);
    try {
      await save();
    } finally {
      if (this.#picks.get(id) === pick) this.#picks.delete(id);
    }
  }
}
