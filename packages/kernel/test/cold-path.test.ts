import { afterEach, describe, expect, it } from 'vitest';
import { coldPath, guardColdPaths } from '@ensydo/kernel';
import { LinkIndex, linkCode } from '@ensydo/kernel';

afterEach(() => guardColdPaths(null));

describe('coldPath (9Ro5GapB)', () => {
  it('runs its builder and returns what it returns, with or without a guard', () => {
    expect(coldPath('x', () => 7)).toBe(7);
    const seen: string[] = [];
    guardColdPaths((name) => seen.push(name));
    expect(coldPath('x', () => 8)).toBe(8);
    expect(seen).toEqual(['x']);
  });

  it('names the link codes, once, when they are first built', () => {
    const seen: string[] = [];
    guardColdPaths((name) => seen.push(name));
    const id = '0123456789abcdefghijkl';
    const links = new LinkIndex([{ id, listId: 'l' }], []);
    expect(seen).toEqual([]);
    expect(links.task(linkCode(id))).toBe(id);
    links.taskCode(id);
    expect(seen).toEqual(['link codes']);
  });
});
