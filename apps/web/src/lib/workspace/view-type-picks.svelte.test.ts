import { describe, expect, it } from 'vitest';
import type { Preset } from './notebooks.js';
import { ViewTypePicks } from './view-type-picks.svelte.js';

/** Saves that end when the test says so, as the workspace's edits do: one after the other */
function slowSaves() {
  const saved = new Map<string, Preset>();
  const picks = new ViewTypePicks();
  const pick = (id: string, type: Preset) => {
    let end!: (error?: Error) => void;
    const stored = new Promise<void>((resolve, reject) => {
      end = (error) => {
        if (error) return reject(error);
        saved.set(id, type);
        resolve();
      };
    });
    const done = picks.pick(id, type, () => stored);
    return (error?: Error) => {
      end(error);
      return done;
    };
  };
  return { saved, pick, shown: (id: string) => picks.over(saved).get(id) };
}

describe('view types picked, still being saved', () => {
  // @feature:views.layout-switch @feature:views.layout-sync
  it("the newest pick shows throughout, an earlier one's save doesn't bring that one back (xDzlhfj8)", async () => {
    const { pick, shown } = slowSaves();
    const board = pick('L', 'board');
    expect(shown('L')).toBe('board');
    const list = pick('L', 'list');
    expect(shown('L')).toBe('list');
    await board();
    expect(shown('L')).toBe('list');
    await list();
    expect(shown('L')).toBe('list');
  });

  it('shows at once over what was saved before, and other lists keep theirs', async () => {
    const { saved, pick, shown } = slowSaves();
    saved.set('L', 'list').set('M', 'notebook');
    const board = pick('L', 'board');
    expect(shown('L')).toBe('board');
    expect(shown('M')).toBe('notebook');
    await board();
    // Saved: another device's pick shows from here on.
    saved.set('L', 'notebook');
    expect(shown('L')).toBe('notebook');
  });

  it("a save that fails shows what's saved again", async () => {
    const { saved, pick, shown } = slowSaves();
    saved.set('L', 'list');
    const board = pick('L', 'board');
    await expect(board(new Error('full'))).rejects.toThrow('full');
    expect(shown('L')).toBe('list');
  });
});
