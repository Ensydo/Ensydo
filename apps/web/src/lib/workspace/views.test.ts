import { describe, expect, it } from 'vitest';
import { tabTitle } from './views';

describe('tabTitle (Akd5Hdly)', () => {
  it('names the built-in view shown, the Inbox and Settings', () => {
    expect(tabTitle('today', 'inbox-id')).toBe('Ensydo - Today');
    expect(tabTitle('habits', 'inbox-id')).toBe('Ensydo - Routines');
    expect(tabTitle('inbox-id', 'inbox-id')).toBe('Ensydo - Inbox');
    expect(tabTitle('trash', 'inbox-id')).toBe('Ensydo - History');
    expect(tabTitle('today', 'inbox-id', true)).toBe('Ensydo - Settings');
    expect(tabTitle('some-list-id', 'inbox-id', true)).toBe('Ensydo - Settings');
  });

  it('never names a list, tag or saved filter: their names are encrypted', () => {
    for (const view of [
      'some-list-id',
      'tag:secret',
      'filter:abc',
      'start',
      'constructor',
      '',
      null,
    ])
      expect(tabTitle(view, 'inbox-id')).toBe('Ensydo');
  });
});
