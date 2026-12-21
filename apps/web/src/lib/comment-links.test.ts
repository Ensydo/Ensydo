import { afterEach, describe, expect, it, vi } from 'vitest';
import { linkCode } from '@ensydo/kernel';
import {
  aimAtComment,
  commentCodeIn,
  commentHash,
  aimedComment,
  shownComment,
} from './comment-links.svelte';
import { openInApp, provideTaskLinks } from './task-links.svelte';

const TASK = '0b6f4a5e-6a43-4a1c-9d7e-3f2f1d2c4b5a';
const COMMENTS = [
  { id: '1c6f4a5e-6a43-4a1c-9d7e-3f2f1d2c4b5a' },
  { id: '2d6f4a5e-6a43-4a1c-9d7e-3f2f1d2c4b5a' },
];
const taskCode = linkCode(TASK);

describe('comment links', () => {
  afterEach(() => {
    // Nothing left aimed at for the next test.
    aimAtComment(taskCode, '');
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('puts the comment code after the task link and reads it back', () => {
    const hash = commentHash(COMMENTS[1]!.id);
    expect(hash).toBe(`#c-${linkCode(COMMENTS[1]!.id)}`);
    expect(commentCodeIn(`https://ensydo.example/t/${taskCode}${hash}`)).toBe(
      linkCode(COMMENTS[1]!.id),
    );
    expect(commentCodeIn(`https://ensydo.example/t/${taskCode}`)).toBeNull();
    expect(commentCodeIn(`https://ensydo.example/t/${taskCode}#top`)).toBeNull();
    expect(commentCodeIn(`https://ensydo.example/t/${taskCode}#c-a/b`)).toBeNull();
  });

  it("gives the aimed-at comment to its own task's comments until it was shown", () => {
    aimAtComment(taskCode, commentHash(COMMENTS[1]!.id));
    expect(aimedComment('3e6f4a5e-6a43-4a1c-9d7e-3f2f1d2c4b5a', COMMENTS)).toBeNull();
    expect(aimedComment(TASK, COMMENTS)).toBe(COMMENTS[1]!.id);
    // (Details replaced before they showed it: the new ones get it too.)
    expect(aimedComment(TASK, COMMENTS)).toBe(COMMENTS[1]!.id);
    shownComment(COMMENTS[0]!.id);
    expect(aimedComment(TASK, COMMENTS)).toBe(COMMENTS[1]!.id);
    shownComment(COMMENTS[1]!.id);
    expect(aimedComment(TASK, COMMENTS)).toBeNull();
  });

  it('waits for a comment not there yet, from when its task shows, but not for ever', () => {
    vi.useFakeTimers();
    aimAtComment(taskCode, commentHash(COMMENTS[1]!.id));
    // (A cold start that waits for an unlock: the clock hasn't started.)
    vi.advanceTimersByTime(120_000);
    expect(aimedComment(TASK, COMMENTS.slice(0, 1))).toBeNull();
    vi.advanceTimersByTime(30_000);
    expect(aimedComment(TASK, COMMENTS)).toBe(COMMENTS[1]!.id);
    vi.advanceTimersByTime(31_000);
    expect(aimedComment(TASK, COMMENTS)).toBeNull();
    expect(aimedComment(TASK, COMMENTS)).toBeNull();
  });

  it('a link to the task alone aims at nothing (and drops an earlier aim)', () => {
    aimAtComment(taskCode, commentHash(COMMENTS[0]!.id));
    aimAtComment(taskCode, '');
    expect(aimedComment(TASK, COMMENTS)).toBeNull();
  });

  it('opening a comment link in the app opens its task and aims at the comment', () => {
    vi.stubGlobal('location', { origin: 'https://ensydo.example' });
    const open = vi.fn();
    const stop = provideTaskLinks({
      find: (code) => (code === taskCode ? ({ id: TASK } as never) : undefined),
      open,
      go: vi.fn(),
      version: () => 0,
    });
    expect(openInApp(`https://ensydo.example/t/${taskCode}${commentHash(COMMENTS[0]!.id)}`)).toBe(
      true,
    );
    expect(open).toHaveBeenCalledWith({ id: TASK }, false);
    expect(aimedComment(TASK, COMMENTS)).toBe(COMMENTS[0]!.id);
    stop();
  });

  it('aims at the comment of the address the app started at', async () => {
    vi.stubGlobal('location', {
      origin: 'https://ensydo.example',
      pathname: `/t/${taskCode}`,
      hash: commentHash(COMMENTS[1]!.id),
    });
    vi.resetModules();
    const fresh = await import('./comment-links.svelte');
    expect(fresh.aimedComment(TASK, COMMENTS)).toBe(COMMENTS[1]!.id);
  });
});
